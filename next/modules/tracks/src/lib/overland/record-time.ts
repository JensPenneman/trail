import { parseIsoTimestamp } from './parse-iso-timestamp.ts';
import { recordLimits } from './record-limits.ts';

export type TimeResult = { ok: true; value: Date } | { ok: false; reason: string };

/** The record's ISO 8601 `timestamp`, validated against the time the upload was received. */
export function recordTime(value: unknown, receivedAt: Date): TimeResult {
  if (value === undefined || value === null) return { ok: false, reason: 'missing timestamp' };
  const time = parseIsoTimestamp(value);
  if (time === null) return { ok: false, reason: 'invalid timestamp' };
  if (time.getTime() > receivedAt.getTime() + recordLimits.maxFutureMs) {
    return { ok: false, reason: 'timestamp is more than 24 h in the future' };
  }
  if (time.getTime() < recordLimits.earliestMs)
    return { ok: false, reason: 'timestamp is before 1990' };
  return { ok: true, value: time };
}
