import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { blankRun } from "../judge-state.ts";
import { openStore } from "../judge-store.ts";
import { fifth, quiet, seventh, sixth, stateFolder } from "./support/state-folder.ts";
import { cell, pday, syncOf } from "./support/stream.ts";

const folder = stateFolder();
const { go, json, names, text } = folder;
const dir = () => folder.dir();
const runs = () => names().filter((name) => name.startsWith("runs/"));

/** A run at `snapshot` that sees a counted difference of positions on 5 December, or one that sees none. */
const seen = (snapshot: string, difference: boolean) =>
  quiet(snapshot, {
    days: [pday({ positions: cell(difference ? 3 : 2, "positions"), positionsKept: null })],
    shadow: {
      head: { sync: syncOf(snapshot, snapshot) },
      days: { "aaaaaaaa/2026-12-05": { positions: cell(2, "positions") } },
    },
  });
const counted = (file: string) =>
  (json(file).diffs as { class: string }[]).map((diff) => diff.class);

describe("the records of one snapshot hour", () => {
  it("never replaces one: a second run of an hour has a name of its own, and what only the first saw shows on the day", () => {
    // the first run sees a difference, the second (a late start in the same hour) does not
    go("2026-12-05T10:30:00.000Z", undefined, seen("2026-12-05T10:30:00.000Z", true));
    const first = text("runs/2026-12-05T10.json");
    go("2026-12-05T10:50:00.000Z", undefined, seen("2026-12-05T10:50:00.000Z", false));
    expect(runs()).toEqual(["runs/2026-12-05T10-1.json", "runs/2026-12-05T10.json"]);
    expect(text("runs/2026-12-05T10.json")).toBe(first);
    expect(counted("runs/2026-12-05T10.json")).toEqual(["counted"]);
    expect(counted("runs/2026-12-05T10-1.json")).toEqual([]);
    go(sixth);
    expect(json("days/2026-12-05.json")).toMatchObject({
      verdict: "dirty",
      s2: { causes: ["counted"] },
      runs: { total: 2 },
    });
  });

  it.each([
    [
      "an hourly run, then an every-day comparison",
      undefined,
      "every-day",
      "T10.json",
      "T10-all-1.json",
    ],
    [
      "an every-day comparison, then an hourly run",
      "every-day",
      undefined,
      "T10-all.json",
      "T10-1.json",
    ],
  ])(
    "keeps both of %s in the hour, each with its content",
    (_name, firstMode, secondMode, one, two) => {
      // an hour earlier a run began the state, as an every-day comparison never does
      go("2026-12-05T09:30:00.000Z");
      go("2026-12-05T10:30:00.000Z", firstMode, seen("2026-12-05T10:30:00.000Z", true));
      go("2026-12-05T10:50:00.000Z", secondMode, seen("2026-12-05T10:50:00.000Z", false));
      expect(
        runs()
          .filter((name) => name.includes("T10"))
          .toSorted(),
      ).toEqual([`runs/2026-12-05${one}`, `runs/2026-12-05${two}`].toSorted());
      expect(counted(`runs/2026-12-05${one}`)).toEqual(["counted"]);
      expect(counted(`runs/2026-12-05${two}`)).toEqual([]);
      go(sixth);
      expect(json("days/2026-12-05.json").s2.causes).toEqual(["counted"]);
    },
  );

  it("reads the records of an hour in the order they were written, eleven of them too", () => {
    const store = openStore(dir(), "2026-12-05T10");
    const hours = ["2026-12-05T09", "2026-12-05T10", "2026-12-05T11"];
    const order = hours.flatMap((hour) =>
      Array.from({ length: hour.endsWith("10") ? 11 : 1 }, (_, number) => ({ hour, number })),
    );
    const made = order.map(({ hour, number }) =>
      store.writeRun(
        { ...blankRun(hour, "2026-12-05"), lagging: number },
        number % 2 === 0 ? "" : "-all",
        [],
      ),
    );
    expect(made.filter((name) => name.startsWith("2026-12-05T10"))).toEqual([
      "2026-12-05T10.json",
      "2026-12-05T10-all-1.json",
      "2026-12-05T10-2.json",
      "2026-12-05T10-all-3.json",
      "2026-12-05T10-4.json",
      "2026-12-05T10-all-5.json",
      "2026-12-05T10-6.json",
      "2026-12-05T10-all-7.json",
      "2026-12-05T10-8.json",
      "2026-12-05T10-all-9.json",
      "2026-12-05T10-10.json",
    ]);
    expect(store.records("", []).map((record) => `${record.hour}:${record.lagging}`)).toEqual(
      order.map(({ hour, number }) => `${hour}:${number}`),
    );
  });

  it("is replaced by no dry run by hand: a run of the same hour leaves the first one's file as it was", () => {
    go(fifth, undefined, seen(fifth, true));
    const before = text("runs/2026-12-05T10.json");
    go("2026-12-05T10:40:00.000Z", undefined, seen("2026-12-05T10:40:00.000Z", false));
    expect(text("runs/2026-12-05T10.json")).toBe(before);
    expect(runs()).toHaveLength(2);
  });
});

describe("the records of the days not yet decided", () => {
  it("makes a day not clean when a record noted for it is gone when it is decided, naming the file as an unreadable one", () => {
    go(fifth);
    expect(json("state.json").noted).toEqual(["2026-12-05T10.json"]);
    rmSync(join(dir(), "runs/2026-12-05T10.json"));
    go(sixth);
    expect(json("days/2026-12-05.json")).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["run-file"] },
      s2: { causes: ["run-file"] },
    });
    expect(json("state.json").noted).toEqual(["2026-12-06T10.json"]);
  });

  it("makes it not clean for the noted record of an hour that has other records too", () => {
    go(fifth);
    go("2026-12-05T10:50:00.000Z");
    rmSync(join(dir(), "runs/2026-12-05T10-1.json"));
    go(sixth);
    expect(json("days/2026-12-05.json").s1.causes).toEqual(["run-file"]);
  });

  it.each([1, 2])(
    "gives the next run of an hour no name of the removed noted record -%i, and the removal is still seen",
    (removed) => {
      go(fifth);
      go("2026-12-05T10:40:00.000Z");
      go("2026-12-05T10:50:00.000Z");
      rmSync(join(dir(), `runs/2026-12-05T10-${removed}.json`));
      go("2026-12-05T10:55:00.000Z");
      // the run took the next number; the removed record stands as one that could not be read
      expect(runs()).toEqual([
        "runs/2026-12-05T10-1.json",
        "runs/2026-12-05T10-2.json",
        "runs/2026-12-05T10-3.json",
        "runs/2026-12-05T10.json",
      ]);
      expect(json(`runs/2026-12-05T10-${removed}.json`).reason).toBe("run_file");
      expect(json("runs/2026-12-05T10-3.json").reason).toBeUndefined();
      go(sixth);
      expect(json("days/2026-12-05.json")).toMatchObject({
        verdict: "dirty",
        s1: { causes: ["run-file"] },
        s2: { causes: ["run-file"] },
      });
    },
  );

  it("makes a day not clean when the record of an every-day comparison noted for it is gone", () => {
    go(fifth);
    go("2026-12-05T11:30:00.000Z", "every-day");
    expect(json("state.json").noted).toEqual(["2026-12-05T10.json", "2026-12-05T11-all.json"]);
    rmSync(join(dir(), "runs/2026-12-05T11-all.json"));
    go(sixth);
    expect(json("days/2026-12-05.json")).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["run-file"] },
    });
  });

  it("gives another every-day comparison of the hour no name of the removed one's, and the removal is still seen", () => {
    go(fifth);
    go("2026-12-05T11:30:00.000Z", "every-day");
    rmSync(join(dir(), "runs/2026-12-05T11-all.json"));
    go("2026-12-05T11:50:00.000Z", "every-day");
    expect(runs()).toEqual(["runs/2026-12-05T10.json", "runs/2026-12-05T11-all-1.json"]);
    go(sixth);
    expect(json("runs/2026-12-05T11-all.json").reason).toBe("run_file");
    expect(json("days/2026-12-05.json")).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["run-file"] },
    });
  });

  it("reads a record that exists whether it was noted or not: a run ended after its record, before the state", () => {
    go(fifth);
    go(sixth);
    // a run of the 6th that saw a difference wrote its record and was ended before it replaced the state
    const ended = mkdtempSync(join(tmpdir(), "compare-ended-"));
    cpSync(dir(), ended, { recursive: true });
    go("2026-12-06T11:30:00.000Z", undefined, undefined, ended);
    writeFileSync(
      join(dir(), "runs/2026-12-06T11.json"),
      JSON.stringify({
        ...json("runs/2026-12-06T11.json", ended),
        diffs: [
          {
            tag: "aaaaaaaa",
            day: "2026-12-06",
            kind: "positions",
            class: "counted",
            production: 3,
            shadow: 2,
            reasons: ["window"],
          },
        ],
      }),
    );
    expect(json("state.json").noted).toEqual(["2026-12-06T10.json"]);
    go(seventh);
    expect(json("days/2026-12-06.json")).toMatchObject({
      verdict: "dirty",
      s2: { causes: ["counted"] },
    });
    rmSync(ended, { recursive: true, force: true });
  });

  it("changes no verdict when a record is removed after its day was decided", () => {
    go(fifth);
    go(sixth);
    const decided = text("days/2026-12-05.json");
    rmSync(join(dir(), "runs/2026-12-05T10.json"));
    go(seventh);
    expect(text("days/2026-12-05.json")).toBe(decided);
    expect(json("days/2026-12-06.json").verdict).toBe("clean");
    expect(json("status.json")).toMatchObject({ counters: { s1: 2, s2: 2 }, stateLost: null });
  });
});
