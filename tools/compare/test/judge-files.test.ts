import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../judge.ts";
import { lostDay } from "../judge-days.ts";
import { blankRun, emptyState } from "../judge-state.ts";
import {
  cell,
  counts,
  device,
  facts,
  lostUpload,
  pday,
  row,
  sha,
  stream,
} from "./support/stream.ts";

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

const files = (folder = dir): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(folder, entry.name)) : [join(folder, entry.name)],
  );
const text = (name: string) => readFileSync(join(dir, name), "utf8");
/** A whole file of a past run or day, as the judge writes them. */
const plant = (name: string) => {
  const [folder, file] = name.split("/") as [string, string];
  const day = file.slice(0, 10);
  const content = folder === "days" ? lostDay(day) : blankRun(file.slice(0, 13), day);
  writeFileSync(join(dir, name), JSON.stringify(content));
};
const lostId = 4711;
const planted = (snapshotAt = "2026-12-05T10:30:00.000Z") =>
  stream({
    // a counted difference of positions, an upload with other log counts, a lost upload the shadow does not hold
    days: [pday({ positions: cell(3, "positions"), positionsKept: null })],
    ingest: [row({ answerSha: sha("one"), peerAnswerSha: sha("two") })],
    lost: [lostUpload({ logId: lostId })],
    head: { snapshotAt, failedWrites: 1 },
    shadow: {
      days: { "aaaaaaaa/2026-12-05": { positions: cell(2, "other") } },
      logs: [
        { sourceLogId: 11, counts: counts() },
        { sourceLogId: lostId, counts: null },
      ],
    },
  });
const run = (input: string, mode?: string, at = "2026-12-05T10:45:00.000Z") => {
  writeFileSync(join(dir, "facts.json"), JSON.stringify(facts()));
  return main(mode, () => input, new Date(at));
};

describe("what a run leaves in the state folder", () => {
  it("writes the run, the status and the state, each by a temporary name renamed, and nothing else", () => {
    run(planted());
    expect(
      files()
        .map((file) => file.slice(dir.length + 1))
        .sort(),
    ).toEqual(["facts.json", "runs/2026-12-05T10.json", "state.json", "status.json"]);
  });

  it("holds counts, tags, UTC days and hours, and none of the fixtures' ids, digests, device ids or times finer than the hour", () => {
    run(planted());
    run(planted(), "every-day");
    run(planted("2026-12-05T23:30:00.000Z"), undefined, "2026-12-05T23:45:00.000Z");
    const all = files().filter((file) => !file.endsWith("facts.json"));
    expect(all.some((file) => file.endsWith("2026-12-05T10-all-1.json"))).toBe(true);
    const forbidden = [
      device().deviceId,
      sha("positions"),
      sha("other"),
      sha("one"),
      sha("two"),
      "MadeUpNet",
      "recordedAt",
      "lat",
      "coordinates",
    ];
    for (const file of all) {
      const content = readFileSync(file, "utf8");
      for (const word of forbidden) expect(content, `${file} holds ${word}`).not.toContain(word);
      // an instant, where there is one, is cut to the hour
      expect(content.match(/T\d\d:(?!00:00\.000Z)\d\d/g), file).toBeNull();
    }
    // the one id: the lost upload's log id, in the state file alone
    expect(
      files()
        .filter((file) => new RegExp(`\\b${lostId}\\b`).test(readFileSync(file, "utf8")))
        .map((file) => file.slice(dir.length + 1)),
    ).toEqual(["state.json"]);
  });

  it("names, for the planted difference, its tag, UTC day and kind with the two counts and the plan's reason", () => {
    run(planted());
    const record = JSON.parse(text("runs/2026-12-05T10.json")) as {
      diffs: object[];
      s1: object;
      loss: object;
    };
    expect(record.diffs).toEqual([
      {
        tag: "aaaaaaaa",
        day: "2026-12-05",
        kind: "positions",
        class: "counted",
        production: 3,
        shadow: 2,
        reasons: ["window"],
      },
    ]);
    expect(record.s1).toMatchObject({ counted: 1, lostUploads: 1 });
    expect(record.loss).toMatchObject({ failedWrites: 1, lostUploads: 1 });
  });

  it("decides the day that ended and carries the flag in the day, the status and the run", () => {
    run(planted());
    run(planted("2026-12-05T23:30:00.000Z"), undefined, "2026-12-05T23:45:00.000Z");
    const verdict = JSON.parse(text("days/2026-12-05.json")) as { verdict: string; loss: object };
    expect(verdict).toMatchObject({ verdict: "dirty", loss: { began: "2026-12-05" } });
    expect(JSON.parse(text("status.json"))).toMatchObject({
      counters: { s1: 0, s2: 0 },
      loss: { lostUploads: 1 },
    });
  });

  it("gives the next run's variables for compare.sql in the state: the hour, the prefix, the log cut, the lost ids, the open ranges", () => {
    run(planted());
    expect(JSON.parse(text("state.json"))).toMatchObject({
      next: {
        since: "2026-12-05T10:00:00.000Z",
        prefix: "0",
        logcut: "2026-12-05T09:00:00.000Z",
        lost: String(lostId),
        open: "",
      },
    });
  });

  it("writes the every-day comparison's run under its own name and the state, never the status or a day", () => {
    run(planted(), "every-day");
    expect(
      files()
        .map((file) => file.slice(dir.length + 1))
        .sort(),
    ).toEqual(["facts.json", "runs/2026-12-05T10-all.json", "state.json"]);
  });

  it("removes runs and days older than the keep days, by the date in their names", () => {
    run(planted());
    for (const folder of ["runs", "days"]) mkdirSync(join(dir, folder), { recursive: true });
    for (const name of [
      "runs/2026-07-01T10.json",
      "days/2026-07-01.json",
      "runs/2026-11-30T10.json",
      "days/2026-11-30.json",
    ])
      plant(name);
    run(planted());
    expect(
      files()
        .map((file) => file.slice(dir.length + 1))
        .filter((name) => name.includes("-07-")),
    ).toEqual([]);
    expect(
      files().some(
        (file) => file.endsWith("2026-11-30T10.json") || file.endsWith("2026-11-30.json"),
      ),
    ).toBe(true);
  });

  it("keeps the oldest day it keeps by the date in the name, and removes the day before", () => {
    // 120 days before 5 December is 7 August
    run(planted());
    for (const folder of ["runs", "days"]) mkdirSync(join(dir, folder), { recursive: true });
    const names = [
      "runs/2026-08-06T23.json",
      "days/2026-08-06.json",
      "runs/2026-08-07T00.json",
      "days/2026-08-07.json",
    ];
    for (const name of names) plant(name);
    run(planted());
    const left = files().map((file) => file.slice(dir.length + 1));
    expect(left.filter((name) => name.includes("-08-06"))).toEqual([]);
    expect(left).toEqual(expect.arrayContaining(names.slice(2)));
  });

  it("carries its state from one run to the next, and reads the hours that ran from runs.log", () => {
    writeFileSync(join(dir, "runs.log"), "2026-12-05T10Z 1m live: psql=0 sync=0 judge=0\n");
    run(planted());
    expect(JSON.parse(text("state.json"))).toMatchObject({ lost: [lostId], loss: "2026-12-05" });
    // the second run reads the first one's state: its flag began before this run's own day
    run(planted("2026-12-06T10:30:00.000Z"), undefined, "2026-12-06T10:45:00.000Z");
    expect(JSON.parse(text("state.json"))).toMatchObject({ decided: "2026-12-05" });
    // the day of the first run, 5 December, ran at hour 10 by runs.log: it is not `no-run`
    expect(JSON.parse(text("days/2026-12-05.json")).s1.causes).not.toContain("no-run");
    expect(JSON.parse(text("status.json")).loss).toMatchObject({ began: "2026-12-05" });
  });

  it("counts the line of a start that found a run live and ended as no run: a day with such lines alone has none", () => {
    writeFileSync(
      join(dir, "runs.log"),
      "2026-12-05T10Z 0m busy: code 3\n2026-12-06T10Z 1m live: psql=0 sync=0 judge=0\n",
    );
    run(planted());
    run(planted("2026-12-06T10:30:00.000Z"), undefined, "2026-12-06T10:45:00.000Z");
    expect(JSON.parse(text("days/2026-12-05.json")).s1.causes).toContain("no-run");
  });

  it("refuses a missing or unusable variable, naming it and no value", () => {
    for (const value of ["abc", "0", "-1", ""]) {
      process.env["COMPARE_KEEP_DAYS"] = value;
      expect(() => run(planted()), value).toThrow("COMPARE_KEEP_DAYS must be a positive number");
    }
    process.env["COMPARE_STATE_DIR"] = "";
    expect(() => run(planted())).toThrow("COMPARE_STATE_DIR must be set");
    delete process.env["COMPARE_STATE_DIR"];
    expect(() => run(planted())).toThrow("COMPARE_STATE_DIR must be set");
  });

  it("refuses an unknown mode, naming no value", () => {
    expect(() => run(planted(), "surprise")).toThrow("unknown mode");
  });

  it("prints the status's counters and the lines the last sync refused on `summary`", () => {
    run(planted());
    expect(main("summary", () => "", new Date())).toBe(
      '{"counters":{"s1":0,"s2":0},"refusedSyncLines":0,"stateLost":null}\n',
    );
  });

  it("holds no digest, id or time when the run was not comparable (test 22): the side and the code only", () => {
    run(planted().split("\n").slice(0, 3).join("\n"));
    const record = JSON.parse(text("runs/2026-12-05T10.json")) as Record<string, unknown>;
    expect(record).toMatchObject({
      result: "not-comparable",
      side: "production",
      reason: "no_end",
    });
    expect(Object.keys(record).sort()).toEqual([
      "causes",
      "day",
      "diffs",
      "hour",
      "lagging",
      "loss",
      "lostFrom",
      "reason",
      "refusedSyncLines",
      "result",
      "s1",
      "s1days",
      "s2",
      "side",
    ]);
  });

  it("starts from a state of nothing: no prefix, no list, no day decided, no pause", () => {
    expect(emptyState()).toEqual({
      since: null,
      logCut: null,
      prefix: 0,
      open: [],
      owed: [],
      noted: [],
      lost: [],
      lostOver: false,
      unsettled: {},
      refused: [],
      syncs: [],
      presets: { a: {}, c: [], set: {}, nulls: {} },
      facts: null,
      loss: null,
      decided: null,
      paused: false,
    });
  });

  it("runs as a program: the mode is its first argument, a refusal names the error and exits with 1, no value printed", () => {
    const program = new URL("../judge.ts", import.meta.url).pathname;
    const start = (args: string[], input = "") =>
      spawnSync(process.execPath, [program, ...args], {
        input,
        encoding: "utf8",
        env: process.env,
      });
    run(planted());
    expect(start(["summary"])).toMatchObject({
      status: 0,
      stdout: '{"counters":{"s1":0,"s2":0},"refusedSyncLines":0,"stateLost":null}\n',
    });
    const refused = start(["surprise"]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toBe("judge: Error\n");
    expect(refused.stdout).toBe("");
  });
});
