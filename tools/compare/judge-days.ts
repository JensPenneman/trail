// The day verdicts (Europe/Brussels days): a day is decided by the first run after it ended that
// compared both sides, within the next day (else as not compared), from the run records of the day and that
// run; dirty with each cause named, not comparable (a pause) when a side could not be reached or no run
// compared the day after it ended, clean only when none of that and the day was compared.
import type { LossFlag, RunRecord } from "./judge-state.ts";
import { brusselsDay, brusselsStart, hourOf, nextBrusselsDay, utcDaysOf } from "./judge-time.ts";

type Verdict = "clean" | "dirty" | "not-comparable";
interface Surface {
  verdict: Verdict;
  causes: string[];
}
export interface DayVerdict {
  day: string;
  verdict: Verdict;
  s1: Surface;
  s2: Surface;
  runs: { total: number; compared: number; unreachable: number };
  /** The most lines the shadow's sync refused at a run of the day: a flag, not a cause. */
  refusedSyncLines: number;
  loss: LossFlag | null;
}
/** A day whose file cannot be read: decided as not compared, with that cause. */
export function lostDay(day: string): DayVerdict {
  const surface = (): Surface => ({ verdict: "not-comparable", causes: ["day-file"] });
  return {
    day,
    verdict: "not-comparable",
    s1: surface(),
    s2: surface(),
    runs: { total: 0, compared: 0, unreachable: 0 },
    refusedSyncLines: 0,
    loss: null,
  };
}

/** Whether a decided day paused the counters for a side that could not be reached. */
export const pauses = (verdict: DayVerdict): boolean =>
  verdict.verdict === "not-comparable" && verdict.runs.unreachable > 0;

/** The UTC days of the days decided as not compared: what is still owed on them is let go. */
export const letGo = (verdicts: DayVerdict[]): string[] =>
  verdicts
    .filter((verdict) => verdict.s1.causes.includes("not-compared"))
    .flatMap((verdict) => utcDaysOf(verdict.day));

/** Whether the lag at the 99th percentile of the rows' buckets (up to 1, 5, 15, 30, 60, 300, more seconds) exceeds 60 s. */
const slow = (buckets: number[]): boolean => {
  const total = buckets.reduce((sum, count) => sum + count, 0);
  let seen = 0;
  for (const [index, count] of buckets.entries()) {
    seen += count;
    if (seen >= 0.99 * total) return index > 4;
  }
  return false;
};

function decide(
  day: string,
  records: RunRecord[],
  closing: RunRecord,
  ranHours: Set<string>,
  paused: boolean,
  notCompared: boolean,
): DayVerdict {
  const utc = utcDaysOf(day);
  const start = hourOf(new Date(brusselsStart(day)).toISOString());
  const seen = records.filter((record) => record.hour >= start && record.hour <= closing.hour);
  const inDay = seen.filter((record) => record.day === day);
  const causes = { s1: new Set<string>(), s2: new Set<string>() };
  for (const record of inDay) {
    for (const cause of record.causes.s1) causes.s1.add(cause);
    for (const cause of record.causes.s2) causes.s2.add(cause);
  }
  // a run that found a kept file lost marks every day it found not yet decided
  if (seen.some((record) => record.lostFrom !== null && record.lostFrom <= day)) {
    causes.s1.add("state-lost");
    causes.s2.add("state-lost");
  }
  const buckets: number[] = [];
  for (const record of seen) {
    for (const diff of record.diffs) {
      if (!["counted", "stuck", "refused"].includes(diff.class)) continue;
      if (utc.includes(diff.day)) causes.s2.add(diff.class);
      // a difference on any other day (a slot, a late day, a loss day, or the run's own UTC day when its Brussels day
      // lies one ahead) marks the day of the run that found it
      else if (record.day === day) causes.s2.add(`${diff.class}:${diff.day}`);
    }
    const rows = record.s1days[day];
    if (rows === undefined) continue;
    if (rows.counted > 0) causes.s1.add("counted");
    if (rows.setAside > 0) causes.s1.add("refused");
    rows.lag.forEach((count, index) => {
      buckets[index] = (buckets[index] ?? 0) + count;
    });
  }
  if (slow(buckets)) causes.s1.add("lag");
  const ran = [...ranHours].some((hour) => brusselsDay(`${hour}:00:00.000Z`) === day);
  if (!ran) {
    causes.s1.add("no-run");
    causes.s2.add("no-run");
  }
  const compared = inDay.filter((record) => record.result === "compared").length;
  const unreachable = inDay.filter(
    (record) => record.result === "not-comparable" && record.side !== "comparer",
  ).length;
  if (unreachable > 0 && paused) {
    causes.s1.add("unreachable");
    causes.s2.add("unreachable");
  }
  const surface = (found: Set<string>): Surface => ({
    verdict:
      found.size > 0
        ? "dirty"
        : unreachable > 0 || compared === 0 || notCompared
          ? "not-comparable"
          : "clean",
    causes: [...found, ...(notCompared ? ["not-compared"] : [])].toSorted(),
  });
  const [s1, s2] = [surface(causes.s1), surface(causes.s2)];
  const all = [s1.verdict, s2.verdict];
  const verdict: Verdict = all.includes("dirty")
    ? "dirty"
    : all.includes("not-comparable")
      ? "not-comparable"
      : "clean";
  return {
    day,
    verdict,
    s1,
    s2,
    runs: { total: inDay.length, compared, unreachable },
    refusedSyncLines: Math.max(0, ...inDay.map((record) => record.refusedSyncLines)),
    loss: closing.loss,
  };
}

export interface Closed {
  verdicts: DayVerdict[];
  decided: string | null;
  paused: boolean;
}

/**
 * Decides every Brussels day that ended before `current`'s, in order. A day is decided by a run of the
 * next day that compared both sides (the next run decides while devices are still catching up, or when this
 * one could not compare); when no run of the next day compared, the first run after it decides the day as
 * not compared. `records` hold every run on file, `current` included.
 */
export function closeDays(
  current: RunRecord,
  records: RunRecord[],
  ranHours: Set<string>,
  decided: string | null,
  paused: boolean,
): Closed {
  const verdicts: DayVerdict[] = [];
  let [last, pause] = [decided, paused];
  const first = records.map((record) => record.day).toSorted()[0] ?? current.day;
  for (
    let day = last === null ? first : nextBrusselsDay(last);
    day < current.day;
    day = nextBrusselsDay(day)
  ) {
    const inWindow = current.day <= nextBrusselsDay(day);
    if (inWindow && (current.result !== "compared" || current.lagging > 0)) break;
    const verdict = decide(day, records, current, ranHours, pause, !inWindow);
    pause = pauses(verdict);
    verdicts.push(verdict);
    last = day;
  }
  return { verdicts, decided: last, paused: pause };
}
