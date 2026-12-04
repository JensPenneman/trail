import { describe, expect, it } from "vitest";
import { emptyState, nextVariables } from "../judge-state.ts";
import { classes, judged } from "./support/judging.ts";
import { cell, counts, device, lostUpload, pday, tagA } from "./support/stream.ts";

const gone = (logId: number) => ({ sourceLogId: logId, counts: null });
const kept = (n: number) =>
  pday({ positions: cell(3, "positions"), positionsKept: cell(n, "kept") });
// the shadow holds what production's positions are without the lost upload's rows
const lostDay = (n = 2, shadowWord = "kept") => ({
  days: [kept(n)],
  lost: [lostUpload()],
  shadow: {
    days: { [`${tagA}/2026-12-05`]: { positions: cell(n, shadowWord) } },
    logs: [gone(21)],
  },
});

describe("a lost upload (section 4.1): found exactly, explained only where the positions match without its rows", () => {
  it("explains a day whose positions match once the lost upload's rows are left out: its own count, no cause, the flag set", () => {
    const run = judged(lostDay());
    expect(classes(run)).toEqual(["positions:explained"]);
    expect(run.record.s2).toMatchObject({ explained: 1, counted: 0 });
    expect(run.record.causes).toEqual({ s1: [], s2: [] });
    expect(run.record.loss).toMatchObject({
      began: "2026-12-05",
      failedWrites: 0,
      lostUploads: 1,
      unexplainedMarks: 0,
      lostCounts: counts(),
    });
    expect(run.state.loss).toBe("2026-12-05");
  });

  it("counts a day with one more position missing than the lost upload explains", () => {
    expect(classes(judged(lostDay(2, "another")))).toEqual(["positions:counted"]);
  });

  it("counts a lost upload's visit that is missing: visits, trips and events have no time of receipt to explain them", () => {
    const base = lostDay();
    const day = { positions: cell(2, "kept"), visits: cell(1, "visits") };
    const run = judged({
      ...base,
      days: [pday({ positionsKept: cell(2, "kept"), visits: cell(2, "visits") })],
      shadow: { ...base.shadow, days: { [`${tagA}/2026-12-05`]: day } },
    });
    expect(classes(run).toSorted()).toEqual(["positions:explained", "visits:counted"]);
  });

  it("counts a candidate the shadow holds although production never queued it, and explains none of that device's days", () => {
    const run = judged({
      ...lostDay(),
      shadow: { days: lostDay().shadow.days, logs: [{ sourceLogId: 21, counts: counts() }] },
    });
    expect(run.record.s1["counted"]).toBe(1);
    expect(Object.values(run.record.s1days)).toMatchObject([{ counted: 1 }]);
    expect(classes(run)).toEqual(["positions:counted"]);
    expect(run.record.loss).toBeNull();
  });

  it("explains none of a device's days while another candidate of it is not a confirmed loss: held, unasked, or cleared", () => {
    const base = lostDay();
    const other = lostUpload({ logId: 22, receivedAt: "2026-12-05T09:30:00.000Z" });
    const days = base.shadow.days;
    const held = { sourceLogId: 22, counts: counts() };
    // the shadow holds the second candidate (applied without a queue row), or has not answered for it
    for (const logs of [[gone(21), held], [gone(21)]]) {
      const run = judged({ ...base, lost: [lostUpload(), other], shadow: { days, logs } });
      expect(classes(run)).toEqual(["positions:counted"]);
    }
    expect(
      classes(
        judged({
          ...base,
          lost: [lostUpload(), other],
          shadow: { days, logs: [gone(21), gone(22)] },
        }),
      ),
    ).toEqual(["positions:explained"]);
  });

  it("counts a day beside a cleared candidate: the shadow lacks the rows of a window that is not a confirmed loss", () => {
    const base = lostDay();
    const days = base.shadow.days;
    // exported with the seed (before its snapshot) or older than the queue's seven days, held by the shadow
    for (const receivedAt of ["2026-11-30T09:00:00.000Z", "2026-11-28T10:00:00.000Z"]) {
      const cleared = lostUpload({ logId: 22, receivedAt });
      const run = judged({
        ...base,
        lost: [lostUpload(), cleared],
        shadow: { days, logs: [gone(21), { sourceLogId: 22, counts: counts() }] },
      });
      expect(classes(run)).toEqual(["positions:counted"]);
      expect(run.record.s1["counted"]).toBe(0);
    }
  });

  it("counts nothing of a candidate the shadow holds from before the seed or from seven days back", () => {
    const old = (receivedAt: string, seededAt = "2026-12-01T09:00:00.000Z") =>
      judged({
        lost: [lostUpload({ receivedAt })],
        shadow: { head: { snapshotAt: seededAt }, logs: [{ sourceLogId: 21, counts: counts() }] },
      });
    expect(old("2026-11-30T09:00:00.000Z").record.s1["counted"]).toBe(0);
    expect(old("2026-12-05T09:00:00.000Z").record.s1["counted"]).toBe(1);
    // received at the very instant of the seed's snapshot: not before it
    expect(old("2026-12-01T09:00:00.000Z").record.s1["counted"]).toBe(1);
    // after the seed and more than seven days before the snapshot: its queue row was pruned
    expect(old("2026-11-28T10:30:00.000Z", "2026-11-20T09:00:00.000Z").record.s1["counted"]).toBe(
      0,
    );
    expect(old("2026-11-28T10:31:00.000Z", "2026-11-20T09:00:00.000Z").record.s1["counted"]).toBe(
      1,
    );
  });

  it("keeps the lost uploads' ids across runs, so that the day is explained again at its slot", () => {
    const first = judged(lostDay());
    expect(first.state.lost).toEqual([21]);
    expect(nextVariables(first.state).lost).toBe("21");
    expect(classes(judged(lostDay(), first.state))).toEqual(["positions:explained"]);
    // an upload the shadow has answered for since is no longer on the list
    expect(
      judged(
        { ...lostDay(), shadow: { logs: [{ sourceLogId: 21, counts: counts() }] } },
        first.state,
      ).state.lost,
    ).toEqual([]);
  });

  it("holds a device lagging while production owes it a row, then judges it", () => {
    const owed = judged({ ...lostDay(), devices: [device({ undelivered: 1 })] });
    expect(classes(owed)).toEqual(["positions:lagging"]);
    expect(classes(judged(lostDay(), owed.state))).toEqual(["positions:explained"]);
  });

  it("keeps exactly 500 lost uploads on the list: the day is not dirty", () => {
    const many = Array.from({ length: 500 }, (_, index) => lostUpload({ logId: 1000 + index }));
    const run = judged({ lost: many, shadow: { logs: many.map((upload) => gone(upload.logId)) } });
    expect(run.state.lost).toHaveLength(500);
    expect(run.state.lostOver).toBe(false);
    expect(nextVariables(run.state).lost.split(",")).toHaveLength(500);
    expect(run.record.causes.s1).not.toContain("lost-list");
  });

  it("puts more than 500 lost uploads out of the list: no list is passed on, the day is dirty lost-list", () => {
    const many = Array.from({ length: 501 }, (_, index) => lostUpload({ logId: 1000 + index }));
    const run = judged({ lost: many, shadow: { logs: many.map((upload) => gone(upload.logId)) } });
    expect(run.state.lost).toHaveLength(500);
    expect(run.state.lostOver).toBe(true);
    expect(nextVariables(run.state).lost).toBe("");
    expect(run.record.causes.s1).toContain("lost-list");
    expect(run.record.causes.s2).toContain("lost-list");
  });
});

describe("the marks of the mirror's log", () => {
  const mark = (at: string, count = 1) => ({ at, event: "write_failed", count });
  const marked = (
    log: ReturnType<typeof mark>[],
    lost = [lostUpload()],
    failedWrites = log.length,
  ) => ({
    head: { failedWrites, log },
    lost,
    shadow: { logs: lost.map((upload) => gone(upload.logId)) },
  });

  it("explains a mark by the lost uploads received since the previous one's time, up to its own", () => {
    const two = [
      lostUpload({ logId: 1, receivedAt: "2026-12-05T08:00:00.000Z" }),
      lostUpload({ logId: 2, receivedAt: "2026-12-05T08:30:00.000Z" }),
    ];
    expect(
      judged(marked([mark("2026-12-05T08:45:00.000Z", 2)], two)).record.loss?.unexplainedMarks,
    ).toBe(0);
    expect(
      judged(marked([mark("2026-12-05T08:45:00.000Z", 3)], two)).record.loss?.unexplainedMarks,
    ).toBe(1);
  });

  it("gives an upload received at a mark's own time to that mark, not to the next one", () => {
    const upload = lostUpload({ logId: 1, receivedAt: "2026-12-05T09:00:00.000Z" });
    const marks = [mark("2026-12-05T09:00:00.000Z"), mark("2026-12-05T09:30:00.000Z")];
    // the first mark has its upload, the second has none
    expect(judged(marked(marks, [upload])).record.loss?.unexplainedMarks).toBe(1);
  });

  it("takes for a mark only a write that failed after the seed", () => {
    const seeded = "2026-12-01T09:00:00.000Z";
    const log = [
      { at: seeded, event: "write_failed", count: 2 },
      { at: "2026-11-30T09:00:00.000Z", event: "write_failed", count: 3 },
      { at: "2026-12-03T09:00:00.000Z", event: "on", count: 4 },
    ];
    expect(judged(marked(log, [], 0)).record.loss).toBeNull();
    expect(
      judged(marked([...log, mark("2026-12-03T10:00:00.000Z")], [], 1)).record.loss,
    ).toMatchObject({
      unexplainedMarks: 1,
    });
  });

  it("does not pair a mark with an upload received after it", () => {
    const later = [lostUpload({ logId: 1, receivedAt: "2026-12-05T09:30:00.000Z" })];
    expect(
      judged(marked([mark("2026-12-05T09:00:00.000Z")], later)).record.loss?.unexplainedMarks,
    ).toBe(1);
  });

  it("labels, while a mark is unexplained, each counted kind where the shadow holds more rows, and no other", () => {
    const run = judged({
      ...marked([mark("2026-12-05T09:00:00.000Z")], []),
      days: [pday({ positions: cell(3, "positions"), visits: cell(1, "visits") })],
      shadow: { days: { [`${tagA}/2026-12-05`]: { positions: cell(4, "more"), visits: cell(0) } } },
    });
    expect(run.record.diffs.map((diff) => [diff.kind, diff.class, diff.label])).toEqual([
      ["positions", "counted", "possibly the lost change"],
      ["visits", "counted", undefined],
    ]);
    expect(run.record.loss).toMatchObject({ failedWrites: 1, unexplainedMarks: 1, lostUploads: 0 });
  });

  it("labels nothing while no mark is unexplained, however many rows the shadow holds", () => {
    const run = judged({
      days: [pday({ positions: cell(3, "positions") })],
      shadow: { days: { [`${tagA}/2026-12-05`]: { positions: cell(4, "more") } } },
    });
    expect(run.record.diffs.map((diff) => [diff.class, diff.label])).toEqual([
      ["counted", undefined],
    ]);
  });

  it("does not label a kind where the shadow holds as many rows as production, whatever their digests", () => {
    const run = judged({
      ...marked([mark("2026-12-05T09:00:00.000Z")], []),
      shadow: { days: { [`${tagA}/2026-12-05`]: { positions: cell(3, "other") } } },
    });
    expect(run.record.diffs.map((diff) => [diff.class, diff.label])).toEqual([
      ["counted", undefined],
    ]);
  });

  it("sets the flag at a lost upload with no mark, and at a mark with no lost upload; none without either", () => {
    expect(judged(marked([], [lostUpload()], 0)).record.loss).toMatchObject({
      failedWrites: 0,
      lostUploads: 1,
    });
    expect(judged(marked([], [], 2)).record.loss).toMatchObject({
      failedWrites: 2,
      lostUploads: 0,
    });
    expect(judged().record.loss).toBeNull();
    // the flag stays once it has begun
    expect(judged({}, { ...emptyState(), loss: "2026-12-03" }).record.loss).toMatchObject({
      began: "2026-12-03",
      lostUploads: 0,
    });
  });
});
