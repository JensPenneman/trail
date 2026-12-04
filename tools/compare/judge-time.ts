// The comparer's times: every one kept in a file is cut to the hour. A day of the verdicts is a
// Europe/Brussels day; a day of a device is a UTC day.

const brussels = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Brussels",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const hour = 3_600_000;
/** How long a sync, a preset sighting or a restart stays in the state. */
export const eightDays = 8 * 24 * hour;

/** `2026-12-05T14` of an instant's text (the hour a run, a sync or a restart belongs to). */
export const hourOf = (instant: string): string => instant.slice(0, 13);
/** The instant's text cut down to its hour: `2026-12-05T14:00:00.000Z`. */
export const hourStart = (instant: string): string => `${hourOf(instant)}:00:00.000Z`;
/** The Europe/Brussels date of an instant. */
export const brusselsDay = (instant: string): string => brussels.format(new Date(instant));
/** The UTC date of an instant. */
export const utcDay = (instant: string): string => instant.slice(0, 10);

/** The first instant of a Europe/Brussels day (local midnight, always a whole UTC hour). */
export function brusselsStart(day: string): number {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  for (let at = midnight - 2 * hour; at <= midnight; at += hour) {
    if (brusselsDay(new Date(at).toISOString()) === day) return at;
  }
  throw new Error(`no start of ${day}`);
}

/** The Europe/Brussels date after `day`. */
export const nextBrusselsDay = (day: string): string =>
  brusselsDay(new Date(brusselsStart(day) + 25 * hour).toISOString());

/** The UTC dates a Europe/Brussels day overlaps (two, always). */
export function utcDaysOf(day: string): string[] {
  const start = brusselsStart(day);
  const last = brusselsStart(nextBrusselsDay(day)) - 1;
  return [...new Set([start, last].map((at) => utcDay(new Date(at).toISOString())))];
}

/** The UTC date before the one of a run's hour `2026-12-05T10`: the first day its window does not read. */
export const dayBefore = (hour: string): string =>
  utcDay(new Date(Date.parse(`${hour.slice(0, 10)}T00:00:00Z`) - 24 * 3_600_000).toISOString());
