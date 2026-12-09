import type { DeviceRecord } from '../device-summary.ts';
import { deviceRefOf } from './device-ref.ts';
import { localTime } from './local-time.ts';
import { oneDecimalOrNull } from './one-decimal-or-null.ts';

/** One visit of the tracks action (its `visits`, parsed), as the rows the action keeps. */
export interface Visit {
  readonly recordedAt: string;
  readonly arrivedAt: string | null;
  readonly departedAt: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly accuracy: number | null;
}

/** A visit as `get_visits` answers it. */
export function visitOf(visit: Visit, device: DeviceRecord, zone: string) {
  const arrived = visit.arrivedAt === null ? null : Date.parse(visit.arrivedAt);
  const departed = visit.departedAt === null ? null : Date.parse(visit.departedAt);
  return {
    device: deviceRefOf(device),
    arrivedAt:
      visit.arrivedAt === null ? null : localTime(Temporal.Instant.from(visit.arrivedAt), zone),
    departedAt:
      visit.departedAt === null ? null : localTime(Temporal.Instant.from(visit.departedAt), zone),
    durationS:
      arrived === null || departed === null ? null : Math.round((departed - arrived) / 1000),
    lat: visit.lat,
    lon: visit.lon,
    accuracyM: oneDecimalOrNull(visit.accuracy),
  };
}
