/*
 * Calendar arithmetic on local dates `YYYY-MM-DD` (validated by the caller) and the local clock of a
 * time zone, for Insights. Instants are epoch milliseconds; no clock is read here.
 */

const dayMs = 86_400_000;
const quarterHourMs = 15 * 60_000;

/** The date as a UTC midnight, for arithmetic only. */
function utcOf(date: string): number {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

const dateOf = (utc: number): string => new Date(utc).toISOString().slice(0, 10);

/** The date `days` later (earlier when negative). */
export function addDays(date: string, days: number): string {
  return dateOf(utcOf(date) + days * dayMs);
}

/** Whole days from `from` to `to`: 0 for the same date, negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / dayMs);
}

/** The ISO day of the week: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  return new Date(utcOf(date)).getUTCDay() || 7;
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Calendar date `YYYY-MM-DD` of an instant (epoch ms) in an IANA time zone. */
export function localDate(instant: number, timeZone: string): string {
  const parts = dateFormatterFor(timeZone).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The wall clock of an instant in a time zone. */
export interface ZonedParts {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

function clockFormatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = clockFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    clockFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Wall-clock fields of an instant (epoch ms) in an IANA time zone. */
export function zonedParts(instant: number, timeZone: string): ZonedParts {
  const parts: ZonedParts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const part of clockFormatterFor(timeZone).formatToParts(new Date(instant))) {
    switch (part.type) {
      case 'year':
      case 'month':
      case 'day':
      case 'hour':
      case 'minute':
      case 'second':
        parts[part.type] = Number(part.value);
        break;
      default:
        break;
    }
  }
  return parts;
}

/** How far the zone's wall clock is ahead of UTC at `instant`, in ms (+2 h for Brussels in summer). */
export function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  // The wall clock has no milliseconds.
  return wallClock - (instant - (((instant % 1000) + 1000) % 1000));
}

/**
 * The instant (epoch ms) a local calendar day begins in `timeZone`. The offset changes around summer
 * time, so the first guess is corrected with the offset at the guess itself; where a zone skips
 * midnight the day starts at the first wall-clock time that exists. Offsets are whole quarter hours,
 * the steps the search takes.
 */
export function startOfLocalDay(date: string, timeZone: string): number {
  const midnightAsUtc = utcOf(date);
  let candidate = midnightAsUtc - zoneOffsetMs(midnightAsUtc, timeZone);
  candidate = midnightAsUtc - zoneOffsetMs(candidate, timeZone);
  // A skipped midnight: on to the first quarter hour that falls on the date.
  for (let step = 0; step < 16 && localDate(candidate, timeZone) !== date; step += 1) {
    candidate += localDate(candidate, timeZone) < date ? quarterHourMs : -quarterHourMs;
  }
  // The earliest instant of the date.
  while (localDate(candidate - quarterHourMs, timeZone) === date) candidate -= quarterHourMs;
  return candidate;
}
