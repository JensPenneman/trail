import { describe, expect, it } from "vitest";
import { okAnswer, presetAnswers } from "../judge-presets.ts";
import { emptyState } from "../judge-state.ts";
import { judged } from "./support/judging.ts";
import { counts, device, row, sha, syncOf, tagA } from "./support/stream.ts";

const [presetOne, presetTwo] = presetAnswers as [string, string];
const synced = { ...emptyState(), syncs: [{ readAt: "2026-12-05T08", at: "2026-12-05T08" }] };
const changed = device({ updatedAt: "2026-12-05T09:30:00.000Z", presetNull: false });
const answering = (production: string, peer: string, seq = 1) =>
  row({ seq, logId: seq + 10, answerSha: production, peerAnswerSha: peer });
const counted = (rows: ReturnType<typeof row>[], state = synced, devices = [changed]) =>
  judged({ ingest: rows, devices }, state);

describe("surface 1: the answers and the counts of each delivered row", () => {
  it("counts a row whose answers or log counts differ, and a log entry the shadow does not hold", () => {
    const run = judged({
      ingest: [
        row({ seq: 1, answerSha: sha("a"), peerAnswerSha: sha("b") }),
        row({ seq: 2, logId: 12 }),
        row({ seq: 3, logId: 13 }),
        row({ seq: 4, logId: 14 }),
        row({ seq: 5, logId: 15 }),
      ],
      shadow: {
        logs: [
          { sourceLogId: 11, counts: counts() },
          { sourceLogId: 12, counts: counts({ events: 9 }) },
          { sourceLogId: 13, counts: null },
          { sourceLogId: 15, counts: counts() },
        ],
      },
    });
    // rows 1 (answer), 2 (counts), 3 (the shadow's entry is null) and 4 (absent) differ; row 5 is equal
    expect(run.record.s1).toMatchObject({ judged: 5, uploads: 5, counted: 4 });
    expect(Object.values(run.record.s1days)[0]).toMatchObject({ judged: 5, counted: 4 });
    expect(run.record.causes.s1).toEqual([]);
  });

  it("skips the answers of a seeded row (it carries no peer digest) but judges its log counts", () => {
    const run = judged({ ingest: [row({ outcome: "seeded", peerAnswerSha: null })] });
    expect(run.record.s1).toMatchObject({ seeded: 1, counted: 0 });
  });

  it("counts a set-aside row once, keeps its device's tag, and reads no digest of it", () => {
    const run = judged({
      ingest: [
        row({
          deliveredAt: null,
          setAsideAt: "2026-12-05T10:10:00.000Z",
          outcome: null,
          answerSha: sha("a"),
          peerAnswerSha: null,
          refusals: 10,
          counts: null,
          logId: null,
        }),
      ],
    });
    expect(run.record.s1).toMatchObject({ setAside: 1, counted: 0 });
    expect(run.state.refused).toEqual([tagA]);
  });

  it("puts each row's lag in its bucket (up to 1, 5, 15, 30, 60, 300 seconds, more)", () => {
    const at = (seconds: number, seq: number) =>
      row({
        seq,
        logId: seq + 10,
        deliveredAt: new Date(
          Date.parse("2026-12-05T10:00:00.000Z") + seconds * 1000,
        ).toISOString(),
      });
    const run = judged({ ingest: [at(0.5, 1), at(5, 2), at(30, 3), at(61, 4), at(400, 5)] });
    expect(Object.values(run.record.s1days)[0]?.lag).toEqual([1, 1, 0, 1, 0, 1, 1]);
  });

  it.each([
    ["pending-age", { head: { oldestPendingAgeS: 3601 } }, { head: { oldestPendingAgeS: 3600 } }],
    [
      "pending-bytes",
      { head: { pendingBytes: 268_435_457 } },
      { head: { pendingBytes: 268_435_456 } },
    ],
    [
      "uploads",
      { devices: [device({ uploadsYesterday: 2001 })] },
      { devices: [device({ uploadsToday: 2000 })] },
    ],
  ])("names the cause %s above its limit and not at it", (cause, above, at) => {
    expect(judged(above).record.causes.s1).toContain(cause);
    expect(judged(at).record.causes.s1).not.toContain(cause);
  });
});

describe("preset cases A, B and C (section 4)", () => {
  it("explains an A once: production answered a preset, the shadow did not have it, the preset changed after the export it had", () => {
    const first = counted([answering(presetOne, okAnswer)]);
    expect(first.record.s1).toMatchObject({ explained: 1, counted: 0 });
    expect(first.state.presets.a).toEqual({ [tagA]: presetOne });
    // a second A while the first is open counts
    const second = counted([answering(presetTwo, okAnswer)], first.state);
    expect(second.record.s1).toMatchObject({ explained: 0, counted: 1 });
  });

  it("does not explain an A when the device's preset changed before the export the shadow had", () => {
    const early = device({ updatedAt: "2026-12-05T07:30:00.000Z" });
    expect(counted([answering(presetOne, okAnswer)], synced, [early]).record.s1).toMatchObject({
      counted: 1,
    });
  });

  it("explains a B: production answered none, the shadow the preset of the device's open A, once", () => {
    const opened = counted([answering(presetOne, okAnswer)]).state;
    const closed = counted([answering(okAnswer, presetOne, 2)], opened);
    expect(closed.record.s1).toMatchObject({ explained: 1, counted: 0 });
    expect(closed.state.presets.a).toEqual({});
    expect(counted([answering(okAnswer, presetOne, 3)], closed.state).record.s1).toMatchObject({
      counted: 1,
    });
  });

  describe("C: a preset a sync brought that production no longer has", () => {
    /** A run at the given hour with a sync of its own (read at the hour's start), production's preset null or not. */
    const hourly = (hour: string, presetNull: boolean, rows: ReturnType<typeof row>[] = []) => ({
      head: { snapshotAt: `2026-12-05T${hour}:30:00.000Z` },
      shadow: {
        head: { sync: syncOf(`2026-12-05T${hour}:00:00.000Z`, `2026-12-05T${hour}:00:05.000Z`) },
      },
      devices: [device({ presetNull })],
      ingest: rows,
    });
    const preset = answering(okAnswer, presetTwo);

    it("explains a C once per change, when a sync saw the preset set and a later one saw it cleared", () => {
      const set = judged(hourly("10", false));
      expect(set.state.presets).toMatchObject({ set: { [tagA]: "2026-12-05T10" }, nulls: {} });
      const cleared = judged(hourly("11", true, [preset]), set.state);
      expect(cleared.record.s1).toMatchObject({ explained: 1, counted: 0 });
      expect(cleared.state.presets).toMatchObject({
        c: [tagA],
        nulls: { [tagA]: "2026-12-05T11" },
      });
      // a second answer of the one change counts
      const again = judged(hourly("12", true, [answering(okAnswer, presetTwo, 2)]), cleared.state);
      expect(again.record.s1).toMatchObject({ explained: 0, counted: 1 });
      // the preset set again, then cleared again: a new change
      const reset = judged(hourly("13", false), again.state);
      expect(reset.state.presets.c).toEqual([]);
      const second = judged(hourly("14", true, [answering(okAnswer, presetTwo, 3)]), reset.state);
      expect(second.record.s1).toMatchObject({ explained: 1, counted: 0 });
    });

    it("does not explain a C while the preset is set again, nor read a sync of an earlier run as its own", () => {
      const cleared = judged(hourly("11", true), judged(hourly("10", false)).state);
      expect(cleared.state.presets.nulls).toEqual({ [tagA]: "2026-12-05T11" });
      const again = judged(hourly("12", false, [answering(okAnswer, presetTwo)]), cleared.state);
      expect(again.record.s1).toMatchObject({ explained: 0, counted: 1 });
      // the head's sync is the last one made: a run whose sync was read in an earlier hour sees nothing of its own
      const stale = judged({
        ...hourly("12", false),
        shadow: { head: { sync: syncOf("2026-12-05T10:00:00.000Z", "2026-12-05T10:00:05.000Z") } },
      });
      expect(stale.state.presets.set).toEqual({});
    });

    it("counts the first answer of a device that never had a preset: a shadow that invents one is not explained", () => {
      const never = judged(hourly("10", true));
      expect(never.state.presets).toMatchObject({ set: {}, nulls: {} });
      const run = judged(hourly("11", true, [preset]), never.state);
      expect(run.record.s1).toMatchObject({ explained: 0, counted: 1 });
    });

    it("counts it while no sync saw the preset set, or none saw it cleared", () => {
      const quiet = { shadow: { head: { sync: null } } };
      // a run without a sync sees nothing of the preset
      const unseen = judged({ ...hourly("10", false), ...quiet });
      expect(unseen.state.presets.set).toEqual({});
      // the preset was seen set and is still set: nothing was cleared
      const set = judged(hourly("10", false));
      expect(judged(hourly("11", false, [preset]), set.state).record.s1).toMatchObject({
        explained: 0,
        counted: 1,
      });
      // cleared at a run without a sync: no later sync saw it null
      expect(
        judged({ ...hourly("11", true, [preset]), ...quiet }, set.state).record.s1,
      ).toMatchObject({ explained: 0, counted: 1 });
    });

    it("does not explain a C when the preset was seen set and null in one hour: the later sync must come later", () => {
      const set = judged(hourly("10", false));
      const same = judged(
        { ...hourly("10", true, [preset]), head: { snapshotAt: "2026-12-05T10:50:00.000Z" } },
        set.state,
      );
      expect(same.record.s1).toMatchObject({ explained: 0, counted: 1 });
    });

    it("forgets what it saw after eight days, and not before", () => {
      const set = judged(hourly("10", false));
      const at = (snapshotAt: string) =>
        judged({ ...hourly("10", true), head: { snapshotAt } }, set.state, new Date(snapshotAt))
          .state.presets.set;
      expect(at("2026-12-13T10:30:00.000Z")).toEqual({ [tagA]: "2026-12-05T10" });
      expect(at("2026-12-13T11:30:00.000Z")).toEqual({});
    });
  });

  it("counts a B with another preset than the open A's, and keeps the A open", () => {
    const opened = counted([answering(presetOne, okAnswer)]).state;
    const other = counted([answering(okAnswer, presetTwo, 2)], opened);
    expect(other.record.s1).toMatchObject({ explained: 0, counted: 1 });
    expect(other.state.presets.a).toEqual({ [tagA]: presetOne });
    // the right preset still closes it
    expect(counted([answering(okAnswer, presetOne, 3)], other.state).record.s1).toMatchObject({
      explained: 1,
    });
  });

  it("counts every other difference of answers: an answer that is not one of the five, two presets", () => {
    expect(counted([answering(sha("other"), okAnswer)]).record.s1).toMatchObject({ counted: 1 });
    expect(counted([answering(presetOne, presetTwo)]).record.s1).toMatchObject({ counted: 1 });
  });
});

describe("the export a preset A is measured against", () => {
  const withoutSync = (updatedAt: string) =>
    counted([answering(presetOne, okAnswer)], emptyState(), [device({ updatedAt })]);

  it("is the seed's hour when no sync has ended yet, and a device changed in that hour or after it is explained", () => {
    // the seed's snapshot lies at 09:00 on 1 December
    expect(withoutSync("2026-12-01T08:59:00.000Z").record.s1).toMatchObject({
      explained: 0,
      counted: 1,
    });
    expect(withoutSync("2026-12-01T09:01:00.000Z").record.s1).toMatchObject({
      explained: 1,
      counted: 0,
    });
  });

  it("is the read of the last sync that ended in an hour before the row's delivery, a device changed in that hour included", () => {
    const state = {
      ...emptyState(),
      syncs: [
        { readAt: "2026-12-05T08", at: "2026-12-05T08" },
        { readAt: "2026-12-05T10", at: "2026-12-05T10" },
      ],
    };
    // delivered in the 10th hour: the sync that ended in it is not before it; the one of the 8th read at 08
    const at = (updatedAt: string) =>
      counted([answering(presetOne, okAnswer)], state, [device({ updatedAt })]).record.s1;
    expect(at("2026-12-05T08:30:00.000Z")).toMatchObject({ explained: 1 });
    expect(at("2026-12-05T07:30:00.000Z")).toMatchObject({ explained: 0, counted: 1 });
  });
});

describe("the lag of a row, by bucket", () => {
  it("puts a lag at an edge in the bucket of the edge, and a millisecond more in the next", () => {
    const edges = [1, 5, 15, 30, 60, 300];
    const lagged = (seconds: number, seq: number) =>
      row({
        seq,
        logId: seq + 10,
        deliveredAt: new Date(
          Date.parse("2026-12-05T10:00:00.000Z") + seconds * 1000,
        ).toISOString(),
      });
    const buckets = (seconds: number[]) =>
      Object.values(
        judged({ ingest: seconds.map((lag, index) => lagged(lag, index + 1)) }).record.s1days,
      )[0]?.lag;
    expect(buckets(edges)).toEqual([1, 1, 1, 1, 1, 1, 0]);
    expect(buckets(edges.map((edge) => edge + 0.001))).toEqual([0, 1, 1, 1, 1, 1, 1]);
  });

  it("counts a set-aside row once on its day", () => {
    const aside = row({ deliveredAt: null, setAsideAt: "2026-12-05T10:10:00.000Z", refusals: 10 });
    expect(Object.values(judged({ ingest: [aside] }).record.s1days)[0]).toMatchObject({
      setAside: 1,
      judged: 1,
    });
  });
});

describe("the span of surface 1: prefix, gaps and ranges still open", () => {
  it("moves the prefix, keeps the missing seq numbers open, and counts each gone once the next run still lacks it", () => {
    const first = judged({
      head: { prefix: 6 },
      ingest: [row({ seq: 5 })],
      gaps: [{ from: 1, to: 4 }],
    });
    expect(first.state).toMatchObject({ prefix: 6, open: [[1, 4]] });
    expect(first.record.s1["gone"]).toBe(0);
    // seq 2 has appeared delivered, 3 and 4 are still missing (gone), 1 is a pending row (neither): stays open
    const second = judged(
      { head: { prefix: 6 }, ingest: [row({ seq: 2 })], gaps: [{ from: 3, to: 4 }] },
      first.state,
    );
    expect(second.record.s1).toMatchObject({ judged: 1, gone: 2 });
    expect(second.state.open).toEqual([[1, 1]]);
  });

  it("opens the gap of a new span again and merges neighbours", () => {
    const run = judged({
      head: { prefix: 9 },
      gaps: [
        { from: 2, to: 3 },
        { from: 4, to: 6 },
      ],
    });
    expect(run.state.open).toEqual([[2, 6]]);
  });

  it("takes a judged row out of the open ranges: at either end, in the middle, and not at the seq next to a range", () => {
    const open = (seq: number) =>
      judged({ ingest: [row({ seq })] }, { ...emptyState(), open: [[3, 5]] }).state.open;
    expect(open(3)).toEqual([[4, 5]]);
    expect(open(5)).toEqual([[3, 4]]);
    expect(open(4)).toEqual([
      [3, 3],
      [5, 5],
    ]);
    expect(open(2)).toEqual([[3, 5]]);
    expect(open(6)).toEqual([[3, 5]]);
  });

  it("keeps ranges that are not neighbours apart, and counts gone the seq numbers a gap holds that were open before", () => {
    const apart = judged({
      head: { prefix: 9 },
      gaps: [
        { from: 2, to: 3 },
        { from: 5, to: 6 },
      ],
    });
    expect(apart.state.open).toEqual([
      [2, 3],
      [5, 6],
    ]);
    // 1 to 2 were open; the run still lacks 1 to 4: two are gone, 3 and 4 are new, nothing else stays
    const next = judged(
      { head: { prefix: 9 }, gaps: [{ from: 1, to: 4 }] },
      { ...emptyState(), open: [[1, 2]] },
    );
    expect(next.record.s1["gone"]).toBe(2);
    expect(next.state.open).toEqual([[3, 4]]);
  });
});
