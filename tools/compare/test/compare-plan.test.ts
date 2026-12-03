import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dayNumber, of, planned, tagOf } from "./support/compare";
import { openProduction } from "./support/production";
import { createRole } from "./support/role";
import { compareLines, owner } from "./support/server";

let role: Awaited<ReturnType<typeof createRole>>;
let device = "";
let bare = "";
const span = 400;
const days = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) =>
    new Date((from + index) * 86_400_000).toISOString().slice(0, 10),
  );

beforeAll(async () => {
  role = await createRole();
  const production = await openProduction();
  const person = await production.person("plan");
  device = await production.device(person, "long");
  bare = await production.device(person, "bare");
  await production.close();
  // one position a day over 400 days, received long ago: no day is late
  const today = Math.floor(Date.now() / 86_400_000);
  await owner(`INSERT INTO locations (device_id, recorded_at, received_at, lat, lon)
    SELECT '${device}', now() - make_interval(days => d) , '2025-01-01', 1, 2 FROM generate_series(0, ${span - 1}) AS d`);
  expect(days(today - span + 1, today)).toHaveLength(span);
});
afterAll(async () => role.drop());

const plan = async (variables: Record<string, string> = {}) => {
  const lines = await compareLines({ since: "2999-01-01T00:00:00.000Z", ...variables });
  return {
    lines,
    days: planned(lines),
    head: of(lines, "p.head")[0] as { snapshotAt: string; slot: number },
  };
};
const spanDays = () => {
  const today = Math.floor(Date.now() / 86_400_000);
  return days(today - span + 1, today);
};

describe("the plan of a run (section 7): the window, the slot, late days, every day", () => {
  it("plans the snapshot's UTC day and the day before for every device, empty or not, with the reason `window`", async () => {
    const { days: planned, head } = await plan();
    const today = head.snapshotAt.slice(0, 10);
    const before = days(dayNumber(today) - 1, dayNumber(today) - 1)[0];
    for (const tag of [tagOf(device), tagOf(bare)]) {
      expect(planned[`${tag}/${today}`]).toContain("window");
      expect(planned[`${tag}/${before}`]).toContain("window");
    }
  });

  it("plans, of the days of a device's span, those whose day number is the run's slot, modulo 24 times 7", async () => {
    const { days: planned, head } = await plan();
    expect(head.slot).toBe(Math.floor(Date.parse(head.snapshotAt) / 3_600_000) % 168);
    const slotted = Object.entries(planned)
      .filter(([, reasons]) => reasons.includes("slot"))
      .map(([key]) => key);
    const expected = spanDays()
      .filter((day) => dayNumber(day) % 168 === head.slot)
      .map((day) => `${tagOf(device)}/${day}`);
    expect(slotted.toSorted()).toEqual(expected.toSorted());
    expect(expected.length).toBeGreaterThanOrEqual(2);
    // each day of a span is the slot of exactly one of the 168 hours of a week
    for (const day of spanDays())
      expect(
        Array.from({ length: 168 }, (_, slot) => slot).filter(
          (slot) => dayNumber(day) % 168 === slot,
        ),
      ).toHaveLength(1);
  });

  it("names the reasons in one order, and plans a day once however many reasons it has", async () => {
    const { lines } = await plan();
    const keys = of(lines, "p.day").map((line) => `${line["tag"]}/${line["day"]}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const line of of(lines, "p.day")) {
      const reasons = line["reasons"] as string[];
      expect(reasons).toEqual(
        ["window", "slot", "late", "loss"].filter((reason) => reasons.includes(reason)),
      );
    }
  });

  it("plans the days of positions received since the previous snapshot hour, the latest seven of a device", async () => {
    await owner(`INSERT INTO locations (device_id, recorded_at, lat, lon)
      SELECT '${device}', now() - make_interval(days => d) + interval '1 minute', 1, 2 FROM generate_series(50, 59) AS d`);
    const late = (planned: Record<string, string[]>) =>
      Object.entries(planned)
        .filter(([, reasons]) => reasons.includes("late"))
        .map(([key]) => key);
    // the positions above carry the time of this insert as received_at
    const { days: found } = await plan({ since: new Date(Date.now() - 3_600_000).toISOString() });
    const expected = days(
      Math.floor(Date.now() / 86_400_000) - 56,
      Math.floor(Date.now() / 86_400_000) - 50,
    );
    expect(late(found).toSorted()).toEqual(
      expected.map((day) => `${tagOf(device)}/${day}`).toSorted(),
    );
    // the cut is an hour before the previous snapshot: a position received 40 minutes before it is late, one 80 minutes before is not
    const previous = Date.now() + 3_600_000;
    const [near, far] = (
      await owner(
        `SELECT recorded_at::date FROM locations WHERE device_id = '${device}' AND received_at > '2025-02-01' ORDER BY recorded_at DESC LIMIT 2`,
      )
    ).split("\n");
    const received = (day: string | undefined, minutes: number) =>
      `UPDATE locations SET received_at = '${new Date(previous - minutes * 60_000).toISOString()}' WHERE device_id = '${device}' AND recorded_at::date = '${day}';`;
    await owner(`${received(near, 40)} ${received(far, 80)}`);
    const edge = late((await plan({ since: new Date(previous).toISOString() })).days);
    expect(edge).toContain(`${tagOf(device)}/${near}`);
    expect(edge).not.toContain(`${tagOf(device)}/${far}`);
    // none of it is late for a run whose previous snapshot came after the insert
    expect(
      late((await plan({ since: new Date(Date.now() + 2 * 3_600_000).toISOString() })).days),
    ).toEqual([]);
    await owner(
      `DELETE FROM locations WHERE device_id = '${device}' AND received_at > '2025-02-01'`,
    );
  });

  it("plans the device-days the previous run left owed, whatever their age, as `late`, once beside any other reason", async () => {
    const { head } = await plan();
    const today = head.snapshotAt.slice(0, 10);
    const yesterday = days(dayNumber(today) - 1, dayNumber(today) - 1)[0] as string;
    // a day of the span that no window, slot or late reading plans, and a device with no record of it
    const old = spanDays().find(
      (day) => dayNumber(day) % 168 !== head.slot && dayNumber(day) < dayNumber(today) - 100,
    ) as string;
    const owed = [tagOf(device), tagOf(bare), "ffffffff"].map((tag) => `${tag}:${old}`);
    const found = await plan({ owed: [...owed, `${tagOf(device)}:${yesterday}`].join(",") });
    expect(found.days[`${tagOf(device)}/${old}`]).toEqual(["late"]);
    expect(found.days[`${tagOf(bare)}/${old}`]).toEqual(["late"]);
    expect(Object.keys(found.days).filter((key) => key.startsWith("ffffffff"))).toEqual([]);
    expect(found.days[`${tagOf(device)}/${yesterday}`]).toEqual(["window", "late"]);
    // a day that is also late by the positions received since the previous snapshot is planned once, with one `late`
    const both = await plan({
      since: "2024-12-31T00:00:00.000Z",
      owed: `${tagOf(device)}:${yesterday}`,
    });
    expect(both.days[`${tagOf(device)}/${yesterday}`]).toEqual(["window", "late"]);
    // nothing owed, nothing more planned
    expect(Object.keys((await plan({ owed: "" })).days)).toEqual(Object.keys((await plan()).days));
  });

  it("plans every day of every device's span, uncapped, when alldays is on", async () => {
    const { days: found, head } = await plan({ alldays: "on" });
    const own = Object.keys(found).filter((key) => key.startsWith(tagOf(device)));
    expect(own.toSorted()).toEqual(
      [...new Set([...spanDays(), head.snapshotAt.slice(0, 10)])]
        .map((day) => `${tagOf(device)}/${day}`)
        .toSorted(),
    );
    expect(Object.keys(found).filter((key) => key.startsWith(tagOf(bare)))).toHaveLength(2);
  });
});
