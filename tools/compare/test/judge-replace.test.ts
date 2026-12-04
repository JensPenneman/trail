import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lostDay } from "../judge-days.ts";
import { blankRun, emptyState } from "../judge-state.ts";
import { emptyStatus } from "../judge-status.ts";
import { openStore } from "../judge-store.ts";

// The judge's files are replaced by writing a temporary name beside the file and moving it over: the machine
// stopping at any point of that leaves the old file whole. The stops are made in the real replacement: the
// write that stops half done, the write that stops empty, and the move that never happens.
const stop = vi.hoisted(() => ({ at: "none", written: [] as string[] }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    writeFileSync: (path: string, data: string) => {
      stop.written.push(path);
      if (stop.at === "empty" || stop.at === "half") {
        fs.writeFileSync(path, stop.at === "empty" ? "" : data.slice(0, data.length / 2));
        throw new Error("stopped");
      }
      fs.writeFileSync(path, data);
    },
    renameSync: (from: string, to: string) => {
      if (stop.at === "unmoved") throw new Error("stopped");
      fs.renameSync(from, to);
    },
  };
});

type Store = ReturnType<typeof openStore>;
const kinds = [
  {
    path: "state.json",
    put: (store: Store, n: number) => store.writeState({ ...emptyState(), prefix: n }),
    get: (store: Store) => store.state().value.prefix,
  },
  {
    path: "status.json",
    put: (store: Store, n: number) => store.writeStatus({ ...emptyStatus(), refusedSyncLines: n }),
    get: (store: Store) => store.status().value.refusedSyncLines,
  },
  {
    path: "days/2026-12-05.json",
    put: (store: Store, n: number) =>
      store.writeDays([{ ...lostDay("2026-12-05"), refusedSyncLines: n }]),
    get: (store: Store) => store.daysAfter("", []).verdicts[0]?.refusedSyncLines,
  },
];
const hour = "2026-12-06T10";
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "compare-replace-"));
  stop.at = "none";
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const files = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(folder, entry.name)).map((name) => `${entry.name}/${name}`)
      : [entry.name],
  );

describe("the replacement of a kept file: written beside it, moved over it", () => {
  it.each(kinds)("writes only the temporary name of $path, then moves it over the file", (kind) => {
    const store = openStore(dir, hour);
    stop.written.length = 0;
    kind.put(store, 1);
    expect(stop.written).toEqual([join(dir, `${kind.path}.tmp`)]);
    expect(files(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it.each(kinds)(
    "leaves $path whole, as it was, when the machine stops in the write or before the move",
    (kind) => {
      const store = openStore(dir, hour);
      kind.put(store, 1);
      const old = readFileSync(join(dir, kind.path), "utf8");
      for (const at of ["empty", "half", "unmoved"]) {
        stop.at = at;
        expect(() => kind.put(store, 2), at).toThrow("stopped");
        stop.at = "none";
        // what is left: the old file, whole, and a temporary name that nothing reads
        expect(readFileSync(join(dir, kind.path), "utf8"), at).toBe(old);
        expect(kind.get(openStore(dir, hour)), at).toBe(1);
        expect(
          files(dir).filter((name) => name.endsWith(".tmp")),
          at,
        ).toEqual([`${kind.path}.tmp`]);
        // the next run's write replaces the leftover by the rule that the same name is written again
        kind.put(openStore(dir, hour), 1);
        expect(
          files(dir).filter((name) => name.endsWith(".tmp")),
          at,
        ).toEqual([]);
        expect(readFileSync(join(dir, kind.path), "utf8"), at).toBe(old);
      }
      kind.put(store, 2);
      expect(kind.get(openStore(dir, hour))).toBe(2);
    },
  );
});

describe("a run's record: written beside its name, moved to a name no record has", () => {
  const record = (lagging: number) => ({ ...blankRun("2026-12-05T10", "2026-12-05"), lagging });

  it("writes only the temporary name, then moves it, and never over an earlier record of the hour", () => {
    const store = openStore(dir, hour);
    stop.written.length = 0;
    store.writeRun(record(1), "", []);
    store.writeRun(record(2), "", []);
    expect(stop.written).toEqual([
      join(dir, "runs/2026-12-05T10.json.tmp"),
      join(dir, "runs/2026-12-05T10-1.json.tmp"),
    ]);
    expect(files(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it.each(["empty", "half", "unmoved"])(
    "leaves the records on file whole when the machine stops in the write of the next ('%s'), and the next write completes it",
    (at) => {
      const store = openStore(dir, hour);
      store.writeRun(record(1), "", []);
      stop.at = at;
      expect(() => store.writeRun(record(2), "", [])).toThrow("stopped");
      stop.at = "none";
      expect(store.records("", []).map((each) => each.lagging)).toEqual([1]);
      expect(files(dir).filter((name) => name.endsWith(".tmp"))).toEqual([
        "runs/2026-12-05T10-1.json.tmp",
      ]);
      store.writeRun(record(3), "", []);
      expect(store.records("", []).map((each) => each.lagging)).toEqual([1, 3]);
      expect(files(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    },
  );
});
