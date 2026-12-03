import { describe, expect, it } from "vitest";
import { closeDays } from "../judge-days.ts";
import { judgeRun } from "../judge-run.ts";
import { emptyState, type RunRecord } from "../judge-state.ts";
import { emptyStatus, updateStatus } from "../judge-status.ts";
import {
  cell,
  device,
  facts,
  lacking,
  pday,
  row,
  sha,
  stream,
  syncOf,
  tagA,
  tagB,
} from "./support/stream.ts";

const differs = { "aaaaaaaa/2026-12-05": { positions: cell(2, "other") } };
/** A run at a time of 5 or 6 December: its record, the stream's snapshot being that time. */
const run = (snapshot: string, scenario: object = {}, state = emptyState()) =>
  judgeRun({
    text: stream({ head: { snapshotAt: snapshot }, ...scenario }),
    facts: facts(),
    state,
    now: new Date(snapshot),
    dutyLimitS: 93_600,
  }).record;
const hours = (...list: string[]) => new Set(list);
const decide = (
  records: RunRecord[],
  ran: Set<string>,
  paused = false,
  decided: string | null = null,
) => {
  const current = records.at(-1) as RunRecord;
  return closeDays(current, records, ran, decided, paused);
};
const ran = hours("2026-12-05T10", "2026-12-05T11", "2026-12-05T23");

describe("the verdict of a day (Europe/Brussels), decided by a run after it that compared both sides", () => {
  const closing = () => run("2026-12-05T23:30:00.000Z");

  it("is clean when the day was compared and nothing in it is named", () => {
    const closed = decide([run("2026-12-05T10:30:00.000Z"), closing()], ran);
    expect(closed.verdicts).toHaveLength(1);
    expect(closed.verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "clean",
      s1: { verdict: "clean", causes: [] },
      s2: { verdict: "clean", causes: [] },
      runs: { total: 1, compared: 1, unreachable: 0 },
    });
    expect(closed.decided).toBe("2026-12-05");
  });

  it("does not decide a day that has not ended, and decides it only once", () => {
    expect(
      decide([run("2026-12-05T10:30:00.000Z"), run("2026-12-05T11:30:00.000Z")], ran).verdicts,
    ).toEqual([]);
    expect(
      decide([run("2026-12-05T10:30:00.000Z"), closing()], ran, false, "2026-12-05").verdicts,
    ).toEqual([]);
  });

  it("is dirty for a counted difference on surface 2 of one of the day's UTC days, with the cause named", () => {
    const closed = decide(
      [run("2026-12-05T10:30:00.000Z", { shadow: { days: differs } }), closing()],
      ran,
    );
    expect(closed.verdicts[0]).toMatchObject({
      verdict: "dirty",
      s1: { verdict: "clean" },
      s2: { verdict: "dirty", causes: ["counted"] },
    });
  });

  it("is dirty on surface 1 for a counted row of that day, a set-aside row, or a lag over 60 s at the 99th percentile", () => {
    const at = (deliveredAt: string, over: object = {}) =>
      run("2026-12-05T10:30:00.000Z", { ingest: [row({ deliveredAt, ...over })] });
    const verdict = (record: RunRecord) => decide([record, closing()], ran).verdicts[0]?.s1;
    expect(verdict(at("2026-12-05T10:00:01.000Z", { answerSha: sha("a") }))).toMatchObject({
      causes: ["counted"],
    });
    expect(
      verdict(
        at("2026-12-05T10:00:01.000Z", {
          deliveredAt: null,
          setAsideAt: "2026-12-05T10:10:00.000Z",
          refusals: 10,
        }),
      ),
    ).toMatchObject({ causes: ["refused"] });
    expect(verdict(at("2026-12-05T10:01:01.000Z"))).toMatchObject({ causes: ["lag"] });
    expect(verdict(at("2026-12-05T10:01:00.000Z"))).toMatchObject({ causes: [] });
  });

  it("is dirty for the run-level causes of any run of the day: each one named", () => {
    const record = run("2026-12-05T10:30:00.000Z", { head: { enabled: false } });
    expect(decide([record, closing()], ran).verdicts[0]).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["stale-off"] },
      s2: { causes: ["stale-off"] },
    });
    const failed = run("2026-12-05T10:30:00.000Z", { shadow: { error: "core.restore_hold" } });
    expect(decide([failed, closing()], ran).verdicts[0]?.s2.causes).toEqual([
      "shadow:core.restore_hold",
    ]);
  });

  it("is a pause when a side could not be reached, and dirty `unreachable` the second such day in a row", () => {
    const down = run("2026-12-05T10:30:00.000Z", { cut: 1 });
    expect(down).toMatchObject({ result: "not-comparable", side: "production", reason: "no_end" });
    const first = decide([down, run("2026-12-05T11:30:00.000Z"), closing()], ran);
    expect(first.verdicts[0]).toMatchObject({
      verdict: "not-comparable",
      runs: { unreachable: 1 },
    });
    expect(first.paused).toBe(true);
    const second = decide([down, closing()], ran, true);
    expect(second.verdicts[0]).toMatchObject({ verdict: "dirty", s1: { causes: ["unreachable"] } });
    expect(second.paused).toBe(false);
  });

  it("is dirty `no-run` when runs.log holds none of its hours, decided by the next run whatever it was", () => {
    const closed = decide([closing()], hours("2026-12-05T23"), false, "2026-12-04");
    expect(closed.verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "dirty",
      s1: { causes: ["no-run"] },
    });
  });

  it("waits while devices are catching up at the run that would decide it, and decides at the next", () => {
    const lagging = run("2026-12-05T23:30:00.000Z", { devices: [device({ undelivered: 1 })] });
    expect(lagging.lagging).toBe(1);
    expect(decide([run("2026-12-05T10:30:00.000Z"), lagging], ran).verdicts).toEqual([]);
    expect(
      decide([run("2026-12-05T10:30:00.000Z"), lagging, run("2026-12-06T00:30:00.000Z")], ran)
        .verdicts,
    ).toHaveLength(1);
  });
});

describe("a device that production has and the shadow lacks: its days are never decided clean without having been compared", () => {
  // device B is created at 22:40 UTC on the 5th with data on the 5th; the shadow answers its day as `unknown` until it has the device
  const created = "2026-12-05T22:40:00.000Z";
  const other = device({
    deviceId: "9b1f2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
    tag: tagB,
    createdAt: created,
  });
  const withB = (at: string, arrived: boolean) =>
    run(at, {
      devices: [device(), other],
      days: [pday(), pday({ tag: tagB })],
      shadow: arrived
        ? {}
        : {
            devices: [{ tag: tagA, personTag: "cccccccc", removalWaiting: false }],
            days: { "bbbbbbbb/2026-12-05": lacking() },
          },
    });
  const first = () => run("2026-12-05T10:30:00.000Z");
  const closing = () => withB("2026-12-05T23:30:00.000Z", false);

  it("keeps the day open at the closing run while the device waits for its sync, its day lagging", () => {
    expect(closing().lagging).toBe(1);
    expect(closing().diffs.map((diff) => `${diff.kind}:${diff.class}`)).toEqual([
      "device:waiting",
      "positions:lagging",
      "visits:lagging",
      "events:lagging",
    ]);
    expect(decide([first(), closing()], ran).verdicts).toEqual([]);
  });

  it("decides the day clean once the device has arrived within its wait and the day was compared equal", () => {
    const arrived = withB("2026-12-06T00:30:00.000Z", true);
    expect(arrived).toMatchObject({ lagging: 0, diffs: [], s2: { cells: 8, equal: 8 } });
    const closed = decide([first(), closing(), arrived], ran);
    expect(closed.verdicts).toHaveLength(1);
    expect(closed.verdicts[0]).toMatchObject({ day: "2026-12-05", verdict: "clean" });
  });

  it("decides the day dirty, counted, when the device never arrives: its day is a difference after the wait", () => {
    const never = withB("2026-12-06T00:50:00.000Z", false);
    expect(never.lagging).toBe(0);
    const closed = decide([first(), closing(), never], ran);
    expect(closed.verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "dirty",
      s2: { verdict: "dirty", causes: ["counted"] },
    });
    expect(closed.verdicts[0]?.s1.verdict).toBe("clean");
  });

  it("marks the day of the run, naming the older day, for a day of the absent device before the day's own two", () => {
    // the device (created that morning) never arrives; a run of the 5th still reads its day of the 3rd
    const long = device({ ...other, createdAt: "2026-12-05T06:00:00.000Z" });
    const found = run("2026-12-05T10:30:00.000Z", {
      devices: [device(), long],
      days: [pday(), pday({ tag: tagB, day: "2026-12-03", reasons: ["late"] })],
      shadow: {
        devices: [{ tag: tagA, personTag: "cccccccc", removalWaiting: false }],
        days: { "bbbbbbbb/2026-12-03": lacking("removed") },
      },
    });
    expect(found.diffs.map((diff) => `${diff.day}:${diff.kind}:${diff.class}`)).toEqual([
      "2026-12-05:device:counted",
      "2026-12-03:positions:counted",
      "2026-12-03:visits:counted",
      "2026-12-03:events:counted",
    ]);
    const closed = decide([found, run("2026-12-05T23:30:00.000Z")], ran);
    expect(closed.verdicts[0]).toMatchObject({
      verdict: "dirty",
      s2: { causes: ["counted", "counted:2026-12-03"] },
    });
  });
});

describe("a day is decided only by a run after it ended that compared both sides", () => {
  const first = () => run("2026-12-05T10:30:00.000Z");
  const closing = (scenario: object = {}) => run("2026-12-05T23:30:00.000Z", scenario);
  const later = () => run("2026-12-06T10:30:00.000Z");
  const hoursRan = hours("2026-12-05T10", "2026-12-05T23", "2026-12-06T10");

  it.each([
    ["production's stream cut", { cut: 1 }],
    ["the shadow silent", { shadow: "none" }],
    ["the shadow's refusal", { shadow: { error: "core.unavailable" } }],
    ["the shadow not seeded", { shadow: { head: { seeded: false, snapshotAt: null } } }],
  ])(
    "keeps the day open when the closing run is not comparable (%s) until a later run compares it",
    (_name, scenario) => {
      // the day was compared and clean at 10:30; the closing run could not compare what was uploaded since
      expect(decide([first(), closing(scenario)], ran).verdicts).toEqual([]);
      const next = decide([first(), closing(scenario), later()], hoursRan);
      expect(next.verdicts).toHaveLength(1);
      expect(next.verdicts[0]).toMatchObject({ day: "2026-12-05" });
      // what the run that did compare found on the day's UTC days is held against it
      const found = decide(
        [
          first(),
          closing(scenario),
          run("2026-12-06T10:30:00.000Z", { shadow: { days: differs } }),
        ],
        hoursRan,
      );
      expect(found.verdicts[0]).toMatchObject({ verdict: "dirty", s2: { causes: ["counted"] } });
    },
  );

  it("holds the closing run's own differences against the day it closes", () => {
    const closed = decide([first(), closing({ shadow: { days: differs } })], ran);
    expect(closed.verdicts[0]).toMatchObject({ verdict: "dirty", s2: { causes: ["counted"] } });
    expect(decide([first(), closing()], ran).verdicts[0]?.verdict).toBe("clean");
  });

  it("decides the day as not compared, with that cause, when no run of the next day compared it", () => {
    const days = ["2026-12-06T10:30:00.000Z", "2026-12-06T22:30:00.000Z"];
    const down = days.map((at) => run(at, { cut: 1 }));
    // the next day is still the window: a run that cannot compare waits
    expect(decide([first(), closing({ cut: 1 }), ...down], hoursRan).verdicts).toEqual([]);
    // the first run after the window decides, whatever it was
    const [after] = [run("2026-12-07T10:30:00.000Z", { cut: 1 })];
    const closed = decide([first(), closing({ cut: 1 }), ...down, after as RunRecord], hoursRan);
    expect(closed.verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "not-comparable",
      s1: { verdict: "not-comparable", causes: ["not-compared"] },
      s2: { verdict: "not-comparable", causes: ["not-compared"] },
    });
    // a run that compares, but only after the window, did not compare the day within it
    const late = decide(
      [first(), closing({ cut: 1 }), ...down, run("2026-12-07T10:30:00.000Z")],
      hoursRan,
    );
    expect(late.verdicts[0]).toMatchObject({
      verdict: "not-comparable",
      s2: { causes: ["not-compared"] },
    });
  });

  it("is dirty, not a pause, when the day not compared has named causes, and `not-compared` is named beside them", () => {
    const stale = run("2026-12-05T10:30:00.000Z", { head: { enabled: false } });
    const [after] = [run("2026-12-07T10:30:00.000Z", { cut: 1 })];
    const closed = decide(
      [stale, closing({ cut: 1 }), after as RunRecord],
      hours("2026-12-05T10", "2026-12-05T23"),
    );
    expect(closed.verdicts[0]).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["not-compared", "stale-off"] },
    });
  });
});

describe("which runs a day's verdict reads", () => {
  const dirtyNeighbour = (at: string) => run(at, { shadow: { days: differs } });
  const ran = hours("2026-12-04T10", "2026-12-05T10", "2026-12-05T23", "2026-12-06T10");

  it("reads the runs from the start of the day to the closing run, no run of the days before or after", () => {
    // a difference on the 4th and the 5th, found by a run of the 4th (Brussels) and one of the 6th
    const before = run("2026-12-04T10:30:00.000Z", {
      days: [pday({ day: "2026-12-04" })],
      shadow: { days: { "aaaaaaaa/2026-12-04": { positions: cell(2, "other") } } },
    });
    const after = dirtyNeighbour("2026-12-06T10:30:00.000Z");
    const [first, closing] = [run("2026-12-05T10:30:00.000Z"), run("2026-12-05T23:30:00.000Z")];
    const closed = closeDays(closing, [before, first, closing, after], ran, "2026-12-04", false);
    expect(closed.verdicts[0]).toMatchObject({ day: "2026-12-05", verdict: "clean" });
  });

  it("is dirty `unreachable` only for a day that had an unreachable run, and a pause is kept only by such a day", () => {
    // a paused day before, and a day that was compared: clean, the pause over
    const compared = decide(
      [run("2026-12-05T10:30:00.000Z"), run("2026-12-05T23:30:00.000Z")],
      ran,
      true,
    );
    expect(compared.verdicts[0]).toMatchObject({ verdict: "clean" });
    expect(compared.paused).toBe(false);
    // a day not compared for want of a seed is no pause: the unreachable day after it is the first
    const notSeeded = { shadow: { head: { seeded: false, snapshotAt: null } } };
    const records = [
      run("2026-12-05T10:30:00.000Z", notSeeded),
      run("2026-12-06T10:30:00.000Z", { cut: 1 }),
      run("2026-12-07T10:30:00.000Z"),
    ];
    const two = closeDays(
      records[2] as RunRecord,
      records,
      hours("2026-12-05T10", "2026-12-06T10", "2026-12-07T10"),
      "2026-12-04",
      false,
    );
    expect(two.verdicts.map((verdict) => [verdict.day, verdict.verdict])).toEqual([
      ["2026-12-05", "not-comparable"],
      ["2026-12-06", "not-comparable"],
    ]);
  });
});

describe("a difference on a day before a run's own two marks the day of the run that found it", () => {
  const old = { "aaaaaaaa/2026-12-01": { positions: cell(2, "other") } };
  const slot = pday({ day: "2026-12-01", reasons: ["slot"] });
  const closing = () => run("2026-12-05T23:30:00.000Z");
  const found = (state = emptyState(), scenario: object = {}) =>
    run("2026-12-05T10:30:00.000Z", { days: [slot], shadow: { days: old }, ...scenario }, state);

  it.each([
    ["counted", emptyState()],
    ["refused", { ...emptyState(), refused: ["aaaaaaaa"] }],
    ["stuck", { ...emptyState(), unsettled: { aaaaaaaa: 2 } }],
  ])(
    "names a %s difference of a slot day, and its day, on the day of the run: never clean",
    (cause, state) => {
      const scenario = cause === "stuck" ? { devices: [device({ undelivered: 1 })] } : {};
      const record = found(state, scenario);
      expect(record.diffs).toMatchObject([{ class: cause, day: "2026-12-01" }]);
      const closed = decide([record, closing()], ran);
      expect(closed.verdicts[0]).toMatchObject({
        day: "2026-12-05",
        verdict: "dirty",
        s2: { verdict: "dirty", causes: [`${cause}:2026-12-01`] },
      });
      // the counters of the status go back to nothing
      const status = updateStatus(
        { ...emptyStatus(), counters: { s1: 4, s2: 4 } },
        closed.verdicts,
        closing(),
      );
      expect(status.counters).toEqual({ s1: 5, s2: 0 });
    },
  );

  it("marks the day of the run that found it, not the day the run closes: a closing run's old-day difference belongs to the next day", () => {
    const fresh = (hour: string) => ({
      shadow: { head: { sync: syncOf(`${hour}:00:00.000Z`, `${hour}:00:05.000Z`) } },
    });
    const next = run("2026-12-05T23:30:00.000Z", {
      days: [slot],
      shadow: { days: old, ...fresh("2026-12-05T23").shadow },
    });
    expect(decide([run("2026-12-05T10:30:00.000Z"), next], ran).verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "clean",
    });
    const second = decide(
      [next, run("2026-12-06T23:30:00.000Z", fresh("2026-12-06T23"))],
      hours("2026-12-05T23", "2026-12-06T23"),
      false,
      "2026-12-05",
    );
    expect(second.verdicts[0]).toMatchObject({
      day: "2026-12-06",
      s2: { causes: ["counted:2026-12-01"] },
    });
  });

  it("marks the day of the run for a difference on the UTC day before the day's own two, even on the run's own UTC day", () => {
    // 23:30 UTC on the 4th is the 5th in Brussels: the 5th's UTC days are the 5th and the 4th, so a difference on the 3rd
    // (one of the run's own two UTC days) marks the 5th, though the 4th was decided before this run found it
    const night = run("2026-12-04T23:30:00.000Z", {
      days: [pday({ day: "2026-12-03" })],
      shadow: { days: { "aaaaaaaa/2026-12-03": { positions: cell(2, "other") } } },
    });
    expect(night.day).toBe("2026-12-05");
    const closed = decide(
      [night, run("2026-12-05T23:30:00.000Z")],
      hours("2026-12-04T23", "2026-12-05T23"),
      false,
      "2026-12-04",
    );
    expect(closed.verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "dirty",
      s2: { causes: ["counted:2026-12-03"] },
    });
  });

  it("does not mark the day for a difference of the run's own two days, which is the day's by its UTC days", () => {
    // the run's days are the 5th and the 4th: a difference on the 4th belongs to the 5th by its UTC days, named plainly
    const record = run("2026-12-05T10:30:00.000Z", {
      days: [pday({ day: "2026-12-04" })],
      shadow: { days: { "aaaaaaaa/2026-12-04": { positions: cell(2, "other") } } },
    });
    expect(decide([record, closing()], ran).verdicts[0]?.s2.causes).toEqual(["counted"]);
  });
});

describe("what the day's verdict says of runs that could not decide", () => {
  const at = (hour: string) => `2026-12-05T${hour}:30:00.000Z`;
  const closing = () => run(at("23"));

  it("is not comparable, never clean, when the day's runs were all not seeded", () => {
    const notSeeded = { shadow: { head: { seeded: false, snapshotAt: null } } };
    const closed = decide([run(at("10"), notSeeded), run(at("11"), notSeeded), closing()], ran);
    expect(closed.verdicts[0]).toMatchObject({
      verdict: "not-comparable",
      runs: { total: 2, compared: 0, unreachable: 0 },
    });
  });

  it("counts the runs that compared, not those the shadow refused", () => {
    const closed = decide(
      [run(at("10")), run(at("11"), { shadow: { error: "core.unavailable" } }), closing()],
      ran,
    );
    expect(closed.verdicts[0]).toMatchObject({ runs: { total: 2, compared: 1, unreachable: 0 } });
  });

  it("is dirty on both surfaces, naming the stream, when a run's stream broke its forms (the comparer's own fault)", () => {
    const record = run(at("10"), { head: { slot: "x" as never } });
    expect(record).toMatchObject({ result: "not-comparable", side: "comparer" });
    expect(decide([record, closing()], ran).verdicts[0]).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["stream:line_form"] },
      s2: { causes: ["stream:line_form"] },
    });
  });

  it("is dirty on surface 2 for a refused difference: a device with a set-aside row", () => {
    const record = run(
      at("10"),
      { shadow: { days: differs } },
      { ...emptyState(), refused: ["aaaaaaaa"] },
    );
    expect(decide([record, closing()], ran).verdicts[0]).toMatchObject({
      s1: { verdict: "clean" },
      s2: { verdict: "dirty", causes: ["refused"] },
    });
  });

  it("flags the lines the shadow's sync refused in the run, the day and the status, without a cause", () => {
    const refusing = (n: number) => ({
      shadow: { head: { sync: syncOf("2026-12-05T10:00:00.000Z", "2026-12-05T10:00:05.000Z", n) } },
    });
    const records = [run(at("10"), refusing(1)), run(at("11"), refusing(3)), closing()];
    expect(records.map((record) => record.refusedSyncLines)).toEqual([1, 3, 0]);
    const closed = decide(records, ran);
    expect(closed.verdicts[0]).toMatchObject({
      verdict: "clean",
      s1: { causes: [] },
      s2: { causes: [] },
      refusedSyncLines: 3,
    });
    expect(updateStatus(emptyStatus(), closed.verdicts, run(at("11"), refusing(3)))).toMatchObject({
      refusedSyncLines: 3,
    });
    // a run that could not compare leaves the last count as it was
    const down = { ...emptyStatus(), refusedSyncLines: 2 };
    expect(updateStatus(down, [], run(at("12"), { cut: 1 })).refusedSyncLines).toBe(2);
  });
});

describe("the status: consecutive clean days per surface", () => {
  const verdict = (
    day: string,
    s1: "clean" | "dirty" | "not-comparable",
    s2: "clean" | "dirty" | "not-comparable",
  ) =>
    ({
      day,
      verdict: s1 === "dirty" || s2 === "dirty" ? "dirty" : "clean",
      s1: { verdict: s1, causes: [] },
      s2: { verdict: s2, causes: [] },
      runs: { total: 1, compared: 1, unreachable: 0 },
      loss: null,
    }) as never;

  it("counts clean days, resets a surface on its dirty day, keeps both over a pause, and remembers the last 30 days", () => {
    const current = run("2026-12-05T10:30:00.000Z");
    let status = updateStatus(
      emptyStatus(),
      [verdict("2026-12-01", "clean", "clean"), verdict("2026-12-02", "clean", "clean")],
      current,
    );
    expect(status.counters).toEqual({ s1: 2, s2: 2 });
    status = updateStatus(status, [verdict("2026-12-03", "clean", "dirty")], current);
    expect(status.counters).toEqual({ s1: 3, s2: 0 });
    status = updateStatus(
      status,
      [verdict("2026-12-04", "not-comparable", "not-comparable")],
      current,
    );
    expect(status.counters).toEqual({ s1: 3, s2: 0 });
    const long = updateStatus(
      emptyStatus(),
      Array.from({ length: 40 }, (_, index) => verdict(`d${index}`, "clean", "clean")),
      current,
    );
    expect(long.last).toHaveLength(30);
    expect(long.lastGoodRun).toBe("2026-12-05T10");
  });
});
