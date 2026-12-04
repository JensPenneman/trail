import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import { main } from "../../judge.ts";
import { facts, stream, syncOf } from "./stream.ts";

/** The runs of three days, 5 to 7 December, each at half past ten. */
export const [fifth, sixth, seventh] = [
  "2026-12-05T10:30:00.000Z",
  "2026-12-06T10:30:00.000Z",
  "2026-12-07T10:30:00.000Z",
];

/** A stream with nothing to report, its sync as old as the run: a day of such runs is clean. */
export const quiet = (snapshot: string, over: object = {}) =>
  stream({
    head: { snapshotAt: snapshot },
    shadow: { head: { sync: syncOf(snapshot, snapshot) } },
    ...over,
  });

/** The judge's own state folder for each test (removed after it), and the helpers that run and read it. */
export function stateFolder() {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "compare-state-"));
    Object.assign(process.env, {
      COMPARE_STATE_DIR: dir,
      COMPARE_DUTY_LIMIT_S: "93600",
      COMPARE_KEEP_DAYS: "120",
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const names = (folder = dir): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? names(join(folder, entry.name)).map((name) => `${entry.name}/${name}`)
        : [entry.name],
    );
  const text = (name: string, folder = dir) => readFileSync(join(folder, name), "utf8");
  return {
    dir: () => dir,
    names,
    text,
    json: (name: string, folder = dir) => JSON.parse(text(name, folder)),
    /** One run at the instant `snapshot` (its hour goes to runs.log), in the folder `where`. */
    go(snapshot: string, mode?: string, input = quiet(snapshot), where = dir): void {
      process.env["COMPARE_STATE_DIR"] = where;
      writeFileSync(join(where, "facts.json"), JSON.stringify(facts()));
      writeFileSync(
        join(where, "runs.log"),
        `${snapshot.slice(0, 13)}Z 1m live: psql=0 sync=0 judge=0\n`,
        { flag: "a" },
      );
      main(mode, () => input, new Date(snapshot));
    },
  };
}
