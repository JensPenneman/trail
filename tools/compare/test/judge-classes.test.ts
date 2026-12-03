import { describe, expect, it } from "vitest";
import { type RowState, states } from "../judge-forms.ts";
import { emptyState } from "../judge-state.ts";
import { classes, judged } from "./support/judging.ts";
import { cell, device, lacking, pday, syncOf, tagA, tagB } from "./support/stream.ts";

const differs = { "aaaaaaaa/2026-12-05": { positions: cell(2, "other") } };
const personTag = "cccccccc";

describe("the classes of a difference on surface 2 (section 4)", () => {
  it("finds nothing when every cell is equal, and counts the cells it compared", () => {
    const run = judged();
    expect(run.record.diffs).toEqual([]);
    expect(run.record.s2).toMatchObject({ cells: 4, equal: 4, counted: 0 });
    expect(run.record.causes).toEqual({ s1: [], s2: [] });
  });

  it("counts a difference of a settled device that no rule explains, with the two counts and the plan's reason", () => {
    const run = judged({ shadow: { days: differs } });
    expect(run.record.diffs).toEqual([
      {
        tag: tagA,
        day: "2026-12-05",
        kind: "positions",
        class: "counted",
        production: 3,
        shadow: 2,
        reasons: ["window"],
      },
    ]);
    expect(run.record.s2).toMatchObject({ counted: 1, equal: 3 });
  });

  it.each([
    ["a row production has not delivered", { devices: [device({ undelivered: 1 })] }],
    ["a person's erasure not delivered", { erasures: [{ personTag, rows: 1 }] }],
    [
      "a day the shadow is ahead of",
      { shadow: { days: { "aaaaaaaa/2026-12-05": { positions: cell(2, "other"), ahead: true } } } },
    ],
  ])("holds a device lagging while there is %s, and stuck at the third run", (_name, scenario) => {
    let state = emptyState();
    const seen: string[] = [];
    for (let run = 0; run < 3; run += 1) {
      const result = judged({ shadow: { days: differs }, ...scenario }, state);
      seen.push(classes(result)[0] ?? "none");
      expect(result.record.lagging).toBe(run < 2 ? 1 : 0);
      state = result.state;
    }
    expect(seen).toEqual(["positions:lagging", "positions:lagging", "positions:stuck"]);
    // settled again: the count starts over
    expect(judged({ shadow: { days: differs } }, state).state.unsettled).toEqual({});
  });

  it("counts a device only the shadow has once, with the other side's one device", () => {
    const run = judged({
      shadow: {
        devices: [
          { tag: tagA, personTag, removalWaiting: false },
          { tag: tagB, personTag, removalWaiting: false },
        ],
      },
    });
    expect(run.record.diffs).toEqual([
      expect.objectContaining({ tag: tagB, day: "2026-12-05", production: 0, shadow: 1 }),
    ]);
    // it holds nothing back: the day that waits for nothing is not left open
    expect(run.record.lagging).toBe(0);
  });

  it.each(["removed", "unknown"] as const)(
    "judges the days of a device the shadow lacks, answered `%s`, as the device: lagging during its two hours, then counted",
    (state) => {
      const only = (created: string, over: object = {}) =>
        judged({
          devices: [device({ createdAt: created, ...over })],
          shadow: { devices: [], days: { "aaaaaaaa/2026-12-05": lacking(state) } },
        });
      // production holds positions, visits and events of the day (trips none): the three of them lag, then count
      const young = only("2026-12-05T08:46:00.000Z");
      expect(classes(young)).toEqual([
        "device:waiting",
        "positions:lagging",
        "visits:lagging",
        "events:lagging",
      ]);
      expect(young.record.lagging).toBe(1);
      expect(young.record.s2).toMatchObject({ cells: 4, equal: 1, lagging: 3, counted: 0 });
      const old = only("2026-12-05T08:45:00.000Z");
      expect(classes(old)).toEqual([
        "device:counted",
        "positions:counted",
        "visits:counted",
        "events:counted",
      ]);
      expect(old.record.lagging).toBe(0);
      expect(old.record.s2).toMatchObject({ cells: 4, equal: 1, counted: 4 });
      // each lies on the day's own day, with the two counts
      expect(old.record.diffs[1]).toMatchObject({
        tag: tagA,
        day: "2026-12-05",
        kind: "positions",
        production: 3,
        shadow: 0,
      });
      // a device of another app is outside the scope, its days with it
      expect(classes(only("2026-12-05T08:45:00.000Z", { app: "owntracks" }))).toEqual([
        "device:outside",
        "positions:outside",
        "visits:outside",
        "events:outside",
      ]);
    },
  );

  it("holds a device the shadow removed after the snapshot as lagging, and counts it once a later snapshot still holds it", () => {
    // the shadow's real answer for a device it removed through the mirror: state removed, its removal made at or
    // after the snapshot (`ahead`), no record of any kind; production's snapshot still holds the device
    const removed = (ahead: boolean, state = emptyState()) =>
      judged(
        {
          devices: [device()],
          shadow: {
            devices: [],
            days: { "aaaaaaaa/2026-12-05": { ...lacking("removed"), ahead } },
          },
        },
        state,
      );
    const first = removed(true);
    expect(classes(first)).toEqual([
      "device:lagging",
      "positions:lagging",
      "visits:lagging",
      "events:lagging",
    ]);
    expect(first.record.lagging).toBe(1);
    expect(first.state.owed).toEqual(["aaaaaaaa:2026-12-05"]);
    // a later snapshot of production still holds it, the removal now older than the snapshot: counted, nothing owed
    const later = removed(false, first.state);
    expect(classes(later)).toEqual([
      "device:counted",
      "positions:counted",
      "visits:counted",
      "events:counted",
    ]);
    expect(later.record.lagging).toBe(0);
    expect(later.state.owed).toEqual([]);
    // and three runs in a row ahead are stuck, never lagging for good: no longer owed
    const third = removed(true, removed(true, first.state).state);
    expect(classes(third)[0]).toBe("device:stuck");
    expect(third.state.owed).toEqual([]);
  });

  it("finds nothing in a day of a device the shadow lacks when production holds no record of it either", () => {
    const empty = pday({ positions: cell(0), visits: cell(0), trips: cell(0), events: cell(0) });
    const run = judged({
      days: [empty],
      devices: [device({ createdAt: "2026-12-05T08:00:00.000Z" })],
      shadow: { devices: [], days: { "aaaaaaaa/2026-12-05": lacking() } },
    });
    expect(classes(run)).toEqual(["device:counted"]);
    expect(run.record.s2).toMatchObject({ cells: 4, equal: 4 });
  });

  it("gives every state a day can be answered with its rule: compared cell by cell, none skipped", () => {
    // one expectation for each state of the closed list (judge-forms' `states`, held against the shadow's own in judge-forms.test.ts)
    const outcomes: Record<RowState, string[]> = {
      live: [],
      removed: ["device:counted", "positions:counted", "visits:counted", "events:counted"],
      unknown: ["device:counted", "positions:counted", "visits:counted", "events:counted"],
    };
    expect(Object.keys(outcomes).sort()).toEqual([...states].sort());
    for (const state of states) {
      const run =
        state === "live"
          ? judged()
          : judged({
              devices: [device({ createdAt: "2026-12-05T08:00:00.000Z" })],
              shadow: { devices: [], days: { "aaaaaaaa/2026-12-05": lacking(state) } },
            });
      expect(classes(run), state).toEqual(outcomes[state]);
      expect(run.record.s2, state).toMatchObject({ cells: 4 });
    }
  });

  it("leaves a device of another app that the shadow lacks to its own count, as outside", () => {
    const run = judged({ devices: [device({ app: "owntracks" })], shadow: { devices: [] } });
    expect(classes(run)).toEqual(["device:outside"]);
    expect(run.record.s2).toMatchObject({ outside: 1, counted: 0 });
    expect(run.record.causes).toEqual({ s1: [], s2: [] });
  });

  it("holds a device only the shadow has: lagging while production owes its id a row, waiting for a removal, else counted", () => {
    const shadow = (removalWaiting: boolean) => ({
      devices: [
        { tag: tagA, personTag, removalWaiting },
        { tag: tagB, personTag, removalWaiting },
      ],
    });
    expect(classes(judged({ shadow: shadow(false), pending: [{ tag: tagB, rows: 1 }] }))).toEqual([
      "device:lagging",
    ]);
    expect(classes(judged({ shadow: shadow(true) }))).toEqual(["device:waiting"]);
    expect(classes(judged({ shadow: shadow(false) }))).toEqual(["device:counted"]);
  });

  it("counts a duty of the shadow only once its oldest is older than the limit", () => {
    const duty = (oldestAgeS: number) => ({
      head: {
        duties: {
          erasures: { waiting: 1, oldestAgeS },
          destructions: { waiting: 0, oldestAgeS: null },
          rangeDeletions: { waiting: 0, oldestAgeS: null },
        },
      },
    });
    expect(judged({ shadow: duty(93_600) }).record.causes.s2).toEqual([]);
    expect(judged({ shadow: duty(93_600) }).record.s2).toMatchObject({
      dutiesWaiting: 1,
      dutyOldestAgeS: 93_600,
    });
    expect(judged({ shadow: duty(93_601) }).record.causes.s2).toEqual(["duty"]);
  });

  it("leaves a device of another app to its own count: no difference, no cause", () => {
    const run = judged({ devices: [device({ app: "owntracks" })], shadow: { days: differs } });
    expect(classes(run)).toEqual(["positions:outside"]);
    expect(run.record.s2).toMatchObject({ outside: 1, counted: 0 });
    expect(run.record.causes).toEqual({ s1: [], s2: [] });
  });

  it("ranks a set-aside row above an explanation: the difference is refused, the device's tag is kept", () => {
    const lost = {
      logId: 21,
      tag: tagA,
      receivedAt: "2026-12-05T09:00:00.000Z",
      counts: {
        records: 3,
        locations: 1,
        duplicates: 0,
        visits: 1,
        trips: 0,
        events: 1,
        rejected: 0,
      },
    };
    const days = [pday({ positionsKept: cell(2, "other") })];
    const scenario = {
      days,
      lost: [lost],
      shadow: { days: differs, logs: [{ sourceLogId: 21, counts: null }] },
    };
    expect(classes(judged(scenario))).toEqual(["positions:explained"]);
    const state = { ...emptyState(), refused: [tagA] };
    expect(classes(judged(scenario, state))).toEqual(["positions:refused"]);
    expect(
      judged({
        ...scenario,
        devices: [device({ setAside: 1 })],
        ingest: [{ ...ingestRow(), setAsideAt: "2026-12-05T10:10:00.000Z", deliveredAt: null }],
      }).state.refused,
    ).toEqual([tagA]);
  });

  it.each([
    ["the switch off", { head: { enabled: false } }, "stale-off"],
    [
      "the switch changed after the seed",
      { head: { changedAt: "2026-12-02T08:00:00.000Z" } },
      "stale-changed",
    ],
    [
      "a dropped row after the seed",
      { head: { log: [{ at: "2026-12-03T08:00:00.000Z", event: "dropped", count: 4 }] } },
      "stale-dropped",
    ],
  ])("calls everything missed, and the day dirty, after %s", (_name, scenario, cause) => {
    const run = judged({ ...scenario, shadow: { days: differs } });
    expect(classes(run)).toEqual(["positions:missed"]);
    expect(run.record.causes.s1).toContain(cause);
    expect(run.record.causes.s2).toContain(cause);
  });

  it("takes a change or a dropped row at the very instant of the seed's snapshot for no stale cause", () => {
    const seeded = "2026-12-01T09:00:00.000Z";
    const run = judged({
      head: { changedAt: seeded, log: [{ at: seeded, event: "dropped", count: 1 }] },
      shadow: { days: differs },
    });
    expect(classes(run)).toEqual(["positions:counted"]);
    expect(run.record.causes.s2).toEqual([]);
  });

  it("does not judge a shadow that says it is seeded with no snapshot, nor one with a snapshot that is not seeded", () => {
    expect(judged({ shadow: { head: { seeded: true, snapshotAt: null } } }).record.result).toBe(
      "not-seeded",
    );
    expect(
      judged({ shadow: { head: { seeded: false, snapshotAt: "2026-12-01T09:00:00.000Z" } } }).record
        .result,
    ).toBe("not-seeded");
  });

  it("does not take a dropped row before the seed, or failed writes and marks, for stale", () => {
    const marks = [1, 2, 3].map((day) => ({
      at: `2026-12-0${day + 1}T08:00:00.000Z`,
      event: "write_failed",
      count: 1,
    }));
    const run = judged({
      head: {
        failedWrites: 3,
        log: [{ at: "2026-11-30T08:00:00.000Z", event: "dropped", count: 1 }, ...marks],
      },
      shadow: { days: differs },
    });
    expect(classes(run)).toEqual(["positions:counted"]);
    expect(run.record.causes.s2.filter((cause) => cause.startsWith("stale"))).toEqual([]);
  });

  it("stops at the shadow's refusal: its code is the cause, and the state does not move", () => {
    const run = judged({ shadow: { error: "core.unavailable" } });
    expect(run.record).toMatchObject({ result: "shadow-error" });
    expect(run.record.causes.s1).toContain("shadow:core.unavailable");
    expect(run.state).toEqual(emptyState());
  });

  it("keeps the hours of the syncs of the last eight days, each once", () => {
    const sync = (hour: string) => ({
      shadow: {
        head: { sync: syncOf(`2026-12-05T${hour}:00:00.000Z`, `2026-12-05T${hour}:00:05.000Z`) },
      },
    });
    const first = judged(sync("10"));
    expect(first.state.syncs).toEqual([{ readAt: "2026-12-05T10", at: "2026-12-05T10" }]);
    // the same sync seen again is not kept twice; a new one is
    const again = judged(sync("10"), first.state);
    expect(again.state.syncs).toHaveLength(1);
    expect(judged(sync("09"), again.state).state.syncs).toHaveLength(2);
    // those that ended before the hour eight days back are dropped
    const old = {
      ...emptyState(),
      syncs: [
        { readAt: "2026-11-27T09", at: "2026-11-27T09" },
        { readAt: "2026-11-27T10", at: "2026-11-27T10" },
      ],
    };
    expect(
      judged({}, old, new Date("2026-12-05T10:45:00.000Z")).state.syncs.map((entry) => entry.at),
    ).toEqual(["2026-11-27T10", "2026-12-05T10"]);
  });

  it("writes nothing of a shadow that is not seeded", () => {
    const run = judged({ shadow: { head: { seeded: false, snapshotAt: null } } });
    expect(run.record.result).toBe("not-seeded");
    expect(run.state).toEqual(emptyState());
  });
});

function ingestRow() {
  return {
    seq: 1,
    tag: tagA,
    logId: 11,
    createdAt: "2026-12-05T10:00:00.000Z",
    deliveredAt: null,
    setAsideAt: null,
    outcome: null,
    answerSha: null,
    peerAnswerSha: null,
    refusals: 10,
    counts: null,
  };
}
