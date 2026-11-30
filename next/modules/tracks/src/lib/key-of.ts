import type { Stored } from './hour-content.ts';

/** The key of a record, as production keys it: its time (a trip's start), and an event's action. */
export function keyOf(record: Stored): string {
  const action = record.action === undefined ? '' : `|${String(record.action)}`;
  return `${String(record.startedAt ?? record.recordedAt)}${action}`;
}
