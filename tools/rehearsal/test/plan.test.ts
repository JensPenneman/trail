import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Counts, countsOf, readCounts } from "../counts.ts";
import { allLines, logLines, positionLines, tripLines, visitLines } from "../lines.ts";
import { digestOf, freeSecondsOf, type Plan, planOf, secondsOf, share } from "../plan.ts";
import { counts } from "./support/standin.ts";

const pinned = new URL("./plan-digest.txt", import.meta.url);
const plan = planOf(counts);
const count = (lines: Iterable<string>) => [...lines].length;
const smoke = readCounts(new URL("../counts.smoke.json", import.meta.url).pathname);

/** Four invented count sets: the tests' own, two others in other zones, of other sizes and seeds, and the runbook's smoke counts. */
const sets: [string, Counts][] = [
  ["the small set", counts],
  [
    "a set of 40 days in New York",
    {
      ...counts,
      seed: 3,
      end: "2026-12-01T00:00:00.000Z",
      days: 40,
      positions: 4000,
      visits: 8,
      trips: 4,
      log: 60,
      largestDay: 400,
      largestHour: { positions: 120, bytes: 90_000 },
      timeZone: "America/New_York",
    },
  ],
  [
    "a set of 60 days in Sydney",
    {
      ...counts,
      seed: 9,
      days: 60,
      positions: 5000,
      visits: 20,
      trips: 6,
      log: 150,
      largestDay: 1000,
      largestHour: { positions: 300, bytes: 200_000 },
      timeZone: "Australia/Sydney",
    },
  ],
  ["the smoke counts of the runbook", smoke],
];

describe.each(sets)("the plan of %s", (_name, given) => {
  const planned = planOf(countsOf(given));

  it("holds exactly the counts it is given", () => {
    const days = planned.days.map((day) => day.positions);
    expect(days.reduce((a, b) => a + b, 0)).toBe(given.positions);
    expect(planned.days).toHaveLength(given.days);
    expect(planned.days.map((day) => day.hours.reduce((a, b) => a + b, 0))).toEqual(days);
    expect(count(planned.days.flatMap((day) => [...positionLines(planned, day.index)]))).toBe(
      given.positions,
    );
    expect(count(visitLines(planned))).toBe(given.visits);
    expect(count(tripLines(planned))).toBe(given.trips);
    expect(count(logLines(planned))).toBe(given.log);
  });

  it("has the largest day, once, and the largest hour inside it", () => {
    const sizes = planned.days.map((day) => day.positions);
    expect(Math.max(...sizes)).toBe(given.largestDay);
    expect(sizes.filter((size) => size === given.largestDay)).toHaveLength(1);
    const { day, hour } = planned.bigHour;
    expect(planned.days[day]?.positions).toBe(given.largestDay);
    expect(planned.days[day]?.hours[hour]).toBe(given.largestHour.positions);
    expect(secondsOf(planned, day, hour)).toHaveLength(given.largestHour.positions);
  });

  it("keeps at least 200 seconds of the largest hour free for the backlog", () => {
    const { day, hour } = planned.bigHour;
    const free = freeSecondsOf(planned, day, hour);
    expect(free.length).toBe(3_600 - given.largestHour.positions);
    expect(free.length).toBeGreaterThanOrEqual(200);
    expect(free.filter((second) => secondsOf(planned, day, hour).includes(second))).toEqual([]);
  });
});

describe("the smoke counts", () => {
  it("give every kind of record a few lines", () => {
    for (const kind of [smoke.positions, smoke.visits, smoke.trips, smoke.log])
      expect(kind).toBeGreaterThanOrEqual(3);
  });
});

describe("the seed", () => {
  const next = (c: Counts): Counts => ({ ...c, seed: c.seed + 1 });
  /** The same days and hours under another seed: only what the seed alone decides can differ. */
  const reseeded = { ...plan, counts: next(counts) };
  /** Every day but the largest at the cap, so that the days' sizes do not depend on the seed at all. */
  const full = { ...counts, days: 4, positions: 1000 + 3 * 999, largestDay: 1000 };

  it("is the same on every run", () => {
    expect(digestOf(plan, allLines(planOf(counts)))).toBe(digestOf(plan, allLines(plan)));
  });

  it("changes the sizes of the days", () => {
    const sizes = (c: Counts) => planOf(c).days.map((day) => day.positions);
    expect(sizes(next(counts))).not.toEqual(sizes(counts));
  });

  it("changes the hours of a day, with the days' sizes held", () => {
    const [one, other] = [planOf(full), planOf(next(full))];
    expect(other.days.map((day) => day.positions)).toEqual(one.days.map((day) => day.positions));
    expect(other.days.map((day) => day.hours)).not.toEqual(one.days.map((day) => day.hours));
  });

  it("changes the seconds of an hour, with its count held", () => {
    expect(secondsOf(reseeded, 0, 12)).not.toEqual(secondsOf(plan, 0, 12));
    expect(secondsOf(reseeded, 0, 12)).toHaveLength(secondsOf(plan, 0, 12).length);
  });

  it("changes what the positions hold besides their ids and times", () => {
    const noise = (p: Plan) =>
      [...positionLines(p, 0)].map((line) => line.split(",").filter((_, n) => n === 5 || n === 8));
    expect(noise(reseeded)).not.toEqual(noise(plan));
  });

  it("changes the digest", () => {
    expect(digestOf(reseeded, allLines(reseeded))).not.toBe(digestOf(plan, allLines(plan)));
  });

  it("matches the pinned digest (REHEARSAL_PIN=1 writes a new one)", () => {
    const digest = digestOf(plan, allLines(plan));
    if (process.env["REHEARSAL_PIN"] === "1") writeFileSync(pinned, `${digest}\n`);
    expect(digest).toBe(readFileSync(pinned, "utf8").trim());
  });
});

describe("share", () => {
  it("sums to the total, in proportion, with no part above the cap", () => {
    const parts = share(100, [1, 1, 2], 100);
    expect(parts).toEqual([25, 25, 50]);
    const capped = share(100, [1, 1, 8], 40);
    expect(capped.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.max(...capped)).toBe(40);
    expect(capped).toEqual([30, 30, 40]);
  });

  it("gives whole numbers when the proportions do not divide", () => {
    const parts = share(10, [1, 1, 1], 10);
    expect(parts.every(Number.isInteger)).toBe(true);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10);
  });
});
