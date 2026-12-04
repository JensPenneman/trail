import { expect, test } from 'vitest';
import { dayRange } from '../src/lib/day-range.ts';
import { daysOfHour } from '../src/lib/days-of-hour.ts';
import { localDateOf } from '../src/lib/local-date-of.ts';
import { localDaysBetween } from '../src/lib/local-days-between.ts';

const at = (text: string) => Temporal.Instant.from(text);
const hours = (date: string, zone: string) => {
  const { from, to } = dayRange(date, zone);
  return (to.epochMilliseconds - from.epochMilliseconds) / 3_600_000;
};

test('a day is the local calendar day of the zone, its end excluded', () => {
  const zone = 'Europe/Brussels';
  expect(localDateOf(at('2026-10-25T23:00:00Z'), zone)).toBe('2026-10-26');
  expect(localDateOf(at('2026-10-25T22:59:59Z'), zone)).toBe('2026-10-25');
  expect(localDaysBetween(at('2026-10-25T23:00:00Z'), at('2026-10-26T22:59:59Z'), zone)).toEqual([
    '2026-10-26',
  ]);
  expect(localDaysBetween(at('2026-10-26T20:00:00Z'), at('2026-10-27T01:00:00Z'), zone)).toEqual([
    '2026-10-26',
    '2026-10-27',
  ]);
  expect(localDaysBetween(at('2026-10-26T12:00:00Z'), at('2026-10-26T12:00:00Z'), zone)).toEqual([
    '2026-10-26',
  ]);
});

test('a day lasts 23 or 25 hours where the clocks change, and 24 otherwise', () => {
  expect(hours('2026-03-29', 'Europe/Brussels')).toBe(23);
  expect(hours('2026-10-25', 'Europe/Brussels')).toBe(25);
  expect(hours('2026-10-26', 'Europe/Brussels')).toBe(24);
  expect(hours('2026-03-08', 'America/New_York')).toBe(23);
  expect(hours('2026-12-01', 'Asia/Tokyo')).toBe(24);
  expect(dayRange('2026-10-25', 'Europe/Brussels').from.toString()).toBe('2026-10-24T22:00:00Z');
  expect(dayRange('2026-10-25', 'Europe/Brussels').to.toString()).toBe('2026-10-25T23:00:00Z');
});

test('a day that starts in a gap of the clocks starts when the clocks jump', () => {
  // Midnight does not exist in Sao Paulo on 2018-11-04 (clocks went 00:00 to 01:00).
  expect(dayRange('2018-11-04', 'America/Sao_Paulo').from.toString()).toBe('2018-11-04T03:00:00Z');
});

test('an hour touches one day, or two where a local midnight falls inside it', () => {
  expect(daysOfHour('2026-12-01T23', 'Europe/Brussels')).toEqual(['2026-12-02']);
  expect(daysOfHour('2026-12-01T22', 'Europe/Brussels')).toEqual(['2026-12-01']);
  // A zone with a half hour offset puts the midnight inside the hour of 18:30 UTC.
  expect(daysOfHour('2026-12-01T18', 'Asia/Kolkata')).toEqual(['2026-12-01', '2026-12-02']);
  expect(daysOfHour('2026-12-01T12', 'UTC')).toEqual(['2026-12-01']);
});
