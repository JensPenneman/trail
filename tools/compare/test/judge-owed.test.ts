import { describe, expect, it } from "vitest";
import { closeDays } from "../judge-days.ts";
import { judgeRun } from "../judge-run.ts";
import { emptyState, nextVariables, type RunRecord, type State } from "../judge-state.ts";
import { dayBefore } from "../judge-time.ts";
import { fifth, seventh, stateFolder } from "./support/state-folder.ts";
import {
  cell,
  device,
  facts,
  lacking,
  pday,
  stream,
  syncOf,
  tagA,
  tagB,
} from "./support/stream.ts";

const ran = new Set(["2026-12-05T10", "2026-12-06T10"]);
const none = { positions: cell(0), visits: cell(0), trips: cell(0), events: cell(0) };
/**
 * A run of the comparer: the days compare.sql plans (the window of the snapshot's UTC day and the day before, and
 * the days the previous run left owed, which it is handed as psql's `owed` and plans as `late`), the state that
 * run left, and what the shadow answers.
 */
function run(
  snapshot: string,
  state: State,
  world: {
    devices: object[];
    data: (tag: string, day: string) => object;
    shadow: {
      devices?: { tag: string; personTag: string; removalWaiting: boolean }[];
      days?: Record<string, object>;
    };
    late?: string[];
  },
) {
  const owed = nextVariables(state)
    .owed.split(",")
    .filter((entry) => entry !== "");
  const planned = [snapshot.slice(0, 10), dayBefore(snapshot), ...(world.late ?? [])];
  const tags = world.devices.map((made) => (made as { tag: string }).tag);
  const days = [
    ...planned.map((day) => [undefined, day] as const),
    ...owed.map((entry) => entry.split(":") as [string, string]),
  ]
    .flatMap(([tag, day]) =>
      tag === undefined ? tags.map((each) => [each, day] as const) : [[tag, day] as const],
    )
    .map(([tag, day]) => pday({ tag, day, reasons: ["window"], ...world.data(tag, day) }));
  return judgeRun({
    text: stream({
      head: { snapshotAt: snapshot },
      devices: world.devices as never,
      days,
      shadow: { head: { sync: syncOf(snapshot, snapshot) }, ...world.shadow },
    }),
    facts: facts(),
    state,
    now: new Date(snapshot),
    dutyLimitS: 93_600,
  });
}
const decide = (records: RunRecord[]) =>
  closeDays(records.at(-1) as RunRecord, records, ran, null, false);

describe("a row left lagging is planned again by every later run, whatever the time between them", () => {
  // device B is created at 22:40 UTC on the 5th; its only data lies on the 4th at 23:30 UTC; the shadow never gets it
  const created = "2026-12-05T22:40:00.000Z";
  const other = device({
    deviceId: "9b1f2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
    tag: tagB,
    createdAt: created,
  });
  const world = (snapshot: string) => ({
    devices: snapshot >= created ? [device(), other] : [device()],
    data: (tag: string, day: string) =>
      tag === tagB ? (day === "2026-12-04" ? { ...none, positions: cell(1, "b") } : none) : {},
    shadow: {
      devices: [{ tag: tagA, personTag: "cccccccc", removalWaiting: false }],
      days: Object.fromEntries(
        ["2026-12-04", "2026-12-05", "2026-12-06"].map((day) => [`${tagB}/${day}`, lacking()]),
      ),
    },
  });
  const early = () =>
    run("2026-12-05T10:30:00.000Z", emptyState(), world("2026-12-05T10:30:00.000Z"));
  const left = () =>
    run("2026-12-05T23:30:00.000Z", early().state, world("2026-12-05T23:30:00.000Z"));

  it("owes the day of a device inside its two-hour wait to the next run, and the run decides nothing meanwhile", () => {
    expect(left().record.lagging).toBe(1);
    expect(left().state.owed).toEqual([`${tagB}:2026-12-04`]);
    expect(nextVariables(left().state).owed).toBe(`${tagB}:2026-12-04`);
    expect(decide([early().record, left().record]).verdicts).toEqual([]);
  });

  it.each([
    ["at once after the wait", "2026-12-06T00:50:00.000Z"],
    ["after three hours with no run", "2026-12-06T03:30:00.000Z"],
  ])(
    "judges the day of the older UTC day %s, counted, and the day it belongs to is dirty",
    (_name, later) => {
      const found = run(later, left().state, world(later));
      expect(found.record.lagging).toBe(0);
      expect(found.record.diffs.map((diff) => `${diff.day}:${diff.kind}:${diff.class}`)).toEqual([
        "2026-12-06:device:counted",
        "2026-12-04:positions:counted",
      ]);
      expect(found.state.owed).toEqual([]);
      const closed = decide([early().record, left().record, found.record]);
      expect(closed.verdicts[0]).toMatchObject({
        day: "2026-12-05",
        verdict: "dirty",
        s2: { causes: ["counted"] },
      });
    },
  );

  it("keeps what is owed through a run that could not compare", () => {
    const stopped = judgeRun({
      text: "",
      facts: facts(),
      state: left().state,
      now: new Date("2026-12-06T01:30:00.000Z"),
      dutyLimitS: 93_600,
    });
    expect(stopped.record.result).toBe("not-comparable");
    expect(stopped.state.owed).toEqual([`${tagB}:2026-12-04`]);
  });
});

describe("a late row of a device on an older day that the mirror has not delivered is owed until it is judged", () => {
  const old = "2026-12-01";
  const shadowHas = (rows: number) => ({
    days: { [`${tagA}/${old}`]: { positions: cell(rows, "x") } },
  });
  // the device has an undelivered row (the mirror has not caught up) until `settled`
  const step = (snapshot: string, state: State, undelivered: number, rows: number) =>
    run(snapshot, state, {
      devices: [device({ undelivered })],
      data: (_tag, day) => (day === old ? { ...none, positions: cell(2, "x") } : {}),
      shadow: shadowHas(rows),
      late: [old],
    });
  const first = () => step("2026-12-05T10:30:00.000Z", emptyState(), 1, 1);

  it("is lagging at the run that found it and at the run after, which plans it as the previous run left it", () => {
    expect(first().record.diffs.map((diff) => `${diff.day}:${diff.class}`)).toEqual([
      `${old}:lagging`,
    ]);
    expect(first().state.owed).toEqual([`${tagA}:${old}`]);
    // the next run's plan holds the old day only because it was owed (it is no longer late, nor in the window)
    const second = run("2026-12-05T11:30:00.000Z", first().state, {
      devices: [device({ undelivered: 1 })],
      data: (_tag, day) => (day === old ? { ...none, positions: cell(2, "x") } : {}),
      shadow: shadowHas(1),
    });
    expect(second.record.diffs.map((diff) => `${diff.day}:${diff.class}`)).toEqual([
      `${old}:lagging`,
    ]);
    expect(second.state.owed).toEqual([`${tagA}:${old}`]);
  });

  it("is equal when the shadow holds the row at the run after next: nothing is owed any more", () => {
    const second = step("2026-12-05T11:30:00.000Z", first().state, 1, 1);
    const third = run("2026-12-05T12:30:00.000Z", second.state, {
      devices: [device({ undelivered: 0 })],
      data: (_tag, day) => (day === old ? { ...none, positions: cell(2, "x") } : {}),
      shadow: shadowHas(2),
    });
    expect(third.record.diffs).toEqual([]);
    expect(third.record.s2).toMatchObject({ cells: 12, equal: 12 });
    expect(third.state.owed).toEqual([]);
  });

  it("is different when it never comes: counted on its old day, which marks the day of the run", () => {
    const second = step("2026-12-05T11:30:00.000Z", first().state, 1, 1);
    const third = run("2026-12-05T12:30:00.000Z", second.state, {
      devices: [device({ undelivered: 0 })],
      data: (_tag, day) => (day === old ? { ...none, positions: cell(2, "x") } : {}),
      shadow: shadowHas(1),
    });
    expect(third.record.diffs.map((diff) => `${diff.day}:${diff.class}`)).toEqual([
      `${old}:counted`,
    ]);
    const closing = run("2026-12-06T10:30:00.000Z", third.state, {
      devices: [device()],
      data: () => ({}),
      shadow: {},
    }).record;
    expect(decide([first().record, third.record, closing]).verdicts[0]).toMatchObject({
      day: "2026-12-05",
      verdict: "dirty",
      s2: { causes: [`counted:${old}`] },
    });
  });
});

describe("what is owed on a day that is decided as not compared is let go", () => {
  const folder = stateFolder();
  const lagging = (snapshot: string, days: string[]) =>
    stream({
      head: { snapshotAt: snapshot },
      devices: [device({ undelivered: 1 })],
      days: days.map((day) => pday({ day })),
      shadow: {
        head: { sync: syncOf(snapshot, snapshot) },
        days: Object.fromEntries(
          days.map((day) => [`${tagA}/${day}`, { positions: cell(2, "other") }]),
        ),
      },
    });

  it("keeps what lies on other days, and lets go of the UTC days of the day it decided", () => {
    folder.go(fifth);
    const night = "2026-12-05T23:30:00.000Z";
    folder.go(night, undefined, lagging(night, ["2026-12-05", "2026-12-04", "2026-12-01"]));
    expect(folder.json("state.json").owed.toSorted()).toEqual([
      `${tagA}:2026-12-01`,
      `${tagA}:2026-12-04`,
      `${tagA}:2026-12-05`,
    ]);
    // two days later a run still finds the device behind; 5 December, which no run of the 6th compared, is decided as not compared
    folder.go(
      seventh,
      undefined,
      lagging(seventh, ["2026-12-07", "2026-12-06", "2026-12-04", "2026-12-01"]),
    );
    expect(folder.json("days/2026-12-05.json")).toMatchObject({
      verdict: "not-comparable",
      s2: { causes: ["not-compared"] },
    });
    expect(folder.json("state.json").owed.toSorted()).toEqual([
      `${tagA}:2026-12-01`,
      `${tagA}:2026-12-06`,
      `${tagA}:2026-12-07`,
    ]);
  });
});

describe("an every-day comparison keeps what it leaves lagging as owed, and the next hourly run judges it", () => {
  const folder = stateFolder();
  const old = "2026-12-01";
  // the device is behind (`undelivered`) and the shadow holds one row less than production on the old day
  const world = (snapshot: string, undelivered: number) =>
    stream({
      head: { snapshotAt: snapshot },
      devices: [device({ undelivered })],
      days: [pday({ day: old })],
      shadow: {
        head: { sync: syncOf(snapshot, snapshot) },
        days: { [`${tagA}/${old}`]: { positions: cell(2, "other") } },
      },
    });

  /** The state without what an every-day comparison may change: `owed`, its `next` variable and the runs it noted. */
  const rest = () => {
    const state = folder.json("state.json");
    for (const key of ["owed", "next", "noted"]) delete state[key];
    return state;
  };

  it("is planned by the run after it (`owed` for compare.sql) and judged there, counted when the row never came", () => {
    folder.go(fifth);
    const before = rest();
    const every = "2026-12-05T11:30:00.000Z";
    folder.go(every, "every-day", world(every, 1));
    expect(rest()).toEqual(before);
    expect(
      folder.json("runs/2026-12-05T11-all.json").diffs.map((diff: { class: string }) => diff.class),
    ).toContain("lagging");
    expect(folder.json("state.json").owed).toEqual([`${tagA}:${old}`]);
    expect(folder.json("state.json").next.owed).toBe(`${tagA}:${old}`);
    const hourly = "2026-12-05T12:30:00.000Z";
    folder.go(hourly, undefined, world(hourly, 0));
    expect(
      folder
        .json("runs/2026-12-05T12.json")
        .diffs.map(
          (diff: { day: string; kind: string; class: string }) =>
            `${diff.day}:${diff.kind}:${diff.class}`,
        ),
    ).toEqual([`${old}:positions:counted`]);
    expect(folder.json("state.json").owed).toEqual([]);
  });

  it("lets what it no longer leaves lagging go from owed, and changes nothing else of the state", () => {
    folder.go(fifth);
    const before = rest();
    const first = "2026-12-05T11:30:00.000Z";
    const second = "2026-12-05T12:30:00.000Z";
    folder.go(first, "every-day", world(first, 1));
    expect(folder.json("state.json").owed).toEqual([`${tagA}:${old}`]);
    folder.go(second, "every-day", world(second, 0));
    expect(folder.json("state.json").owed).toEqual([]);
    expect(folder.json("state.json").next.owed).toBe("");
    expect(rest()).toEqual(before);
  });
});
