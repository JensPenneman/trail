import { addDays, daysBetween, isoWeekday } from './calendar.ts';
import type { Bucket, Period } from './types.ts';

/** A request covers at most this many years. */
export const insightsMaxYears = 3;

const pad = (value: number): string => String(value).padStart(2, '0');

/** A period that breaks the rules of a request: its order, its span, or a day that is no day. */
export class PeriodRefusal extends Error {}

/**
 * The last local day a period that starts on `from` may end on: the day before the same date
 * `insightsMaxYears` later (29 February moves to 1 March).
 */
export function lastInsightsDay(from: string): string {
  const [year = 0, month = 1, day = 1] = from.split('-').map(Number);
  const end = new Date(Date.UTC(year + insightsMaxYears, month - 1, day - 1));
  return `${end.getUTCFullYear()}-${pad(end.getUTCMonth() + 1)}-${pad(end.getUTCDate())}`;
}

/** The earliest first day of a period that ends on `to`: the inverse of `lastInsightsDay`. */
export function firstInsightsDay(to: string): string {
  const [year = 0] = to.split('-').map(Number);
  // Two days before the same date three years earlier, then forward to the first that reaches `to`.
  let from = addDays(`${String(year - insightsMaxYears).padStart(4, '0')}${to.slice(4)}`, -2);
  while (lastInsightsDay(from) < to) from = addDays(from, 1);
  return from;
}

/**
 * The local days a request covers: `to` is today when left out, `from` the first day with data
 * (`firstDay`, or `to` when there is none) but no more than three years before `to`. A given `from`
 * and `to` are checked for their order and span; a left-out one is worked out here.
 */
export function resolvePeriod(
  query: { from?: string | undefined; to?: string | undefined },
  today: string,
  firstDay: string | null,
): Period {
  const to = query.to ?? today;
  const earliest = firstInsightsDay(to);
  let from = query.from;
  if (from === undefined) {
    // The first day with data, but never after `to` nor more than three years before it.
    if (firstDay === null || firstDay > to) from = to;
    else if (firstDay < earliest) from = earliest;
    else from = firstDay;
  }
  if (to < from) throw new PeriodRefusal('`to` must not be before `from`');
  if (from < earliest) {
    throw new PeriodRefusal(`The period can span at most ${insightsMaxYears} years`);
  }
  return { from, to, days: daysBetween(from, to) + 1 };
}

/** The period of as many days just before: what the deltas compare with. */
export function previousPeriod(period: Period): Period {
  return {
    from: addDays(period.from, -period.days),
    to: addDays(period.from, -1),
    days: period.days,
  };
}

/** The steps of a series by the period's length: ≤ 31 days by day, ≤ 26 weeks by week, else by month. */
export function bucketFor(days: number): Bucket {
  if (days <= 31) return 'day';
  if (days <= 26 * 7) return 'week';
  return 'month';
}

/** The first day of the step a date falls in: itself, its week's Monday, its month's 1st. */
export function bucketOf(date: string, bucket: Bucket): string {
  switch (bucket) {
    case 'day':
      return date;
    case 'week':
      return addDays(date, 1 - isoWeekday(date));
    case 'month':
      return `${date.slice(0, 7)}-01`;
  }
}

/** Every step of the period, by its first day, in order. */
export function bucketsOf(period: Period, bucket: Bucket): string[] {
  const buckets: string[] = [];
  for (
    let date = bucketOf(period.from, bucket);
    date <= period.to;
    date = bucketOf(addDays(date, bucket === 'week' ? 7 : bucket === 'month' ? 31 : 1), bucket)
  ) {
    buckets.push(date);
  }
  return buckets;
}
