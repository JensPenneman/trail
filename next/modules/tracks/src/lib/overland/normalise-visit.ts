import { asRecord } from './as-record.ts';
import { extraOf } from './extra-of.ts';
import { nonNegativeRealOrNull } from './non-negative-real-or-null.ts';
import { parseIsoTimestamp } from './parse-iso-timestamp.ts';
import { parsePointGeometry } from './parse-point-geometry.ts';
import { recordTime } from './record-time.ts';
import { type Normalised, rejected, type Visit } from './records.ts';

const mapped = new Set([
  'action',
  'timestamp',
  'arrival_date',
  'departure_date',
  'horizontal_accuracy',
]);

const yearMs = 366 * 86_400_000;

// iOS reports an unknown arrival as `distantPast` and an ongoing visit's departure as
// `distantFuture`; any such far-away date is no date.
const visitDate = (value: unknown, receivedAt: Date): Date | null => {
  const date = parseIsoTimestamp(value);
  if (date === null) return null;
  if (date.getUTCFullYear() < 1990 || date.getTime() > receivedAt.getTime() + yearMs) return null;
  return date;
};

/** A CLVisit record (`properties.action === "visit"`). */
export function normaliseVisit(record: unknown, receivedAt: Date): Normalised<Visit> {
  const feature = asRecord(record);
  if (feature === null) return rejected('record is not an object');
  const properties = asRecord(feature.properties);
  if (properties === null) return rejected('missing properties');
  const geometry = parsePointGeometry(feature.geometry);
  if (!geometry.ok) return rejected(geometry.reason);
  const time = recordTime(properties.timestamp, receivedAt);
  if (!time.ok) return rejected(time.reason);
  return {
    ok: true,
    value: {
      recordedAt: time.value,
      arrivedAt: visitDate(properties.arrival_date, receivedAt),
      departedAt: visitDate(properties.departure_date, receivedAt),
      lat: geometry.lat,
      lon: geometry.lon,
      horizontalAccuracy: nonNegativeRealOrNull(properties.horizontal_accuracy),
      extra: extraOf(properties, mapped),
    },
  };
}
