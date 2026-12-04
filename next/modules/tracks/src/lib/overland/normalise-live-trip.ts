import { asRecord } from './as-record.ts';
import { nonNegativeOrNull } from './non-negative-or-null.ts';
import { recordTime } from './record-time.ts';
import { textOrNull } from './text-or-null.ts';

/** A trip in progress on the phone, as the device keeps it. */
export interface LiveTrip {
  readonly mode: string;
  readonly startedAt: string;
  readonly distanceM: number;
}

/** The upload's top-level `trip`, or null when it is absent or has no usable start. */
export function normaliseLiveTrip(value: unknown, receivedAt: Date): LiveTrip | null {
  const trip = asRecord(value);
  if (trip === null) return null;
  const startedAt = recordTime(trip.start, receivedAt);
  if (!startedAt.ok) return null;
  return {
    mode: textOrNull(trip.mode) ?? 'unknown',
    startedAt: startedAt.value.toISOString(),
    distanceM: nonNegativeOrNull(trip.distance) ?? 0,
  };
}
