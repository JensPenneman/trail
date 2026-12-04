import { createHash } from "node:crypto";
import { hourlyWeights } from "../load/lib/profiles.js";
import { between, randomFor } from "../load/lib/random.js";
import type { Counts } from "./counts.ts";

const dayMs = 86_400_000;
const hourSeconds = 3_600;

/** One UTC day of the history: its start, its positions and how they lie in its 24 hours. */
interface Day {
  index: number;
  start: number;
  positions: number;
  hours: number[];
}

export interface Plan {
  counts: Counts;
  days: Day[];
  /** The one hour (day index, hour) whose text exceeds the import's call size. */
  bigHour: { day: number; hour: number };
}

/** Whole numbers that sum to `total`, in proportion to `weights`, none above `cap` (largest remainder, then the excess moves on). */
export function share(total: number, weights: readonly number[], cap: number): number[] {
  const out = weights.map(() => 0);
  let open = weights.map((_, i) => i);
  let left = total;
  while (left > 0 && open.length > 0) {
    const sum = open.reduce((s, i) => s + (weights[i] ?? 0), 0);
    const exact = open.map((i) => (left * (weights[i] ?? 0)) / sum);
    const floors = exact.map((x) => Math.floor(x));
    let extra = left - floors.reduce((s, x) => s + x, 0);
    const order = exact
      .map((x, k) => [x - Math.floor(x), k] as const)
      .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const [, k] of order) {
      if (extra-- > 0) floors[k] = (floors[k] ?? 0) + 1;
    }
    const next: number[] = [];
    open.forEach((i, k) => {
      const room = cap - (out[i] ?? 0);
      const put = Math.min(floors[k] ?? 0, room);
      out[i] = (out[i] ?? 0) + put;
      left -= put;
      if ((out[i] ?? 0) < cap) next.push(i);
    });
    open = next;
  }
  if (left > 0) throw new Error("plan: the positions do not fit under the cap");
  return out;
}

/** The plan: a pure function of the counts, deterministic from their seed. */
export function planOf(counts: Counts): Plan {
  const last = Math.floor(Date.parse(counts.end) / dayMs) * dayMs;
  const random = randomFor("t24", "days", counts.seed);
  const bigDay = Math.floor(counts.days * 0.6);
  const others = Array.from({ length: counts.days }, (_, i) => i).filter((i) => i !== bigDay);
  const sizes = share(
    counts.positions - counts.largestDay,
    others.map(() => between(random, 0.6, 1.4)),
    counts.largestDay - 1,
  );
  const days: Day[] = [];
  for (let index = 0; index < counts.days; index += 1) {
    const positions = index === bigDay ? counts.largestDay : (sizes[others.indexOf(index)] ?? 0);
    const draw = randomFor("t24", "hours", counts.seed, index);
    const weights = hourlyWeights.map((w: number) => w * between(draw, 0.7, 1.3));
    const bigHour = index === bigDay ? 9 : -1;
    const fixed = bigHour < 0 ? 0 : counts.largestHour.positions;
    const rest = share(
      positions - fixed,
      weights.filter((_, h) => h !== bigHour),
      hourSeconds,
    );
    const hours = weights.map((_, h) => (h === bigHour ? fixed : (rest.shift() ?? 0)));
    days.push({ index, start: last - (counts.days - index) * dayMs, positions, hours });
  }
  return { counts, days, bigHour: { day: bigDay, hour: 9 } };
}

/** The seconds of an hour that hold a position, sorted (selection sampling, seeded by day and hour). */
export function secondsOf(plan: Plan, day: number, hour: number): number[] {
  const need = plan.days[day]?.hours[hour] ?? 0;
  const random = randomFor("t24", "seconds", plan.counts.seed, day, hour);
  const used: number[] = [];
  for (let second = 0; second < hourSeconds && used.length < need; second += 1) {
    if (random() * (hourSeconds - second) < need - used.length) used.push(second);
  }
  return used;
}

/** The seconds of an hour with no position: where B4's backlog goes. */
export function freeSecondsOf(plan: Plan, day: number, hour: number): number[] {
  const used = new Set(secondsOf(plan, day, hour));
  return Array.from({ length: hourSeconds }, (_, s) => s).filter((s) => !used.has(s));
}

/** SHA-256 of the lines a plan writes (and its day counts): the pinned value of the tests. */
export function digestOf(plan: Plan, lines: Iterable<string>): string {
  const hash = createHash("sha256").update(JSON.stringify(plan.days));
  for (const line of lines) hash.update(line).update("\n");
  return hash.digest("hex");
}
