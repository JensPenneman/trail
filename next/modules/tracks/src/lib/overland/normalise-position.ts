import { asRecord } from './as-record.ts';
import { extraOf } from './extra-of.ts';
import { nonNegativeRealOrNull } from './non-negative-real-or-null.ts';
import { parsePointGeometry } from './parse-point-geometry.ts';
import { realOrNull } from './real-or-null.ts';
import { recordTime } from './record-time.ts';
import { type Normalised, type Position, rejected } from './records.ts';
import { storableText } from './storable-text.ts';
import { textOrNull } from './text-or-null.ts';

const batteryStates = ['unknown', 'charging', 'full', 'unplugged'];

/** Battery level 0..1; -1 (unknown) and anything out of range become null. */
const batteryLevelOf = (value: unknown): number | null => {
  const level = nonNegativeRealOrNull(value);
  return level !== null && level <= 1 ? level : null;
};

const stringArrayOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string').map(storableText) : [];

/** Properties kept in their own fields; the rest (tracking stats, unique_id, ...) goes to `extra`. */
const mapped = new Set([
  'timestamp',
  'altitude',
  'speed',
  'course',
  'horizontal_accuracy',
  'vertical_accuracy',
  'speed_accuracy',
  'course_accuracy',
  'motion',
  'battery_level',
  'battery_state',
  'wifi',
]);

/** A location point. */
export function normalisePosition(record: unknown, receivedAt: Date): Normalised<Position> {
  const feature = asRecord(record);
  if (feature === null) return rejected('record is not an object');
  const properties = asRecord(feature.properties);
  if (properties === null) return rejected('missing properties');
  const geometry = parsePointGeometry(feature.geometry);
  if (!geometry.ok) return rejected(geometry.reason);
  const time = recordTime(properties.timestamp, receivedAt);
  if (!time.ok) return rejected(time.reason);

  // A negative vertical accuracy means the altitude itself is invalid.
  const rawVertical = realOrNull(properties.vertical_accuracy);
  const altitudeValid = rawVertical === null || rawVertical >= 0;

  return {
    ok: true,
    value: {
      recordedAt: time.value,
      lat: geometry.lat,
      lon: geometry.lon,
      altitude: altitudeValid ? realOrNull(properties.altitude) : null,
      speed: nonNegativeRealOrNull(properties.speed),
      course: nonNegativeRealOrNull(properties.course),
      horizontalAccuracy: nonNegativeRealOrNull(properties.horizontal_accuracy),
      verticalAccuracy: altitudeValid ? rawVertical : null,
      speedAccuracy: nonNegativeRealOrNull(properties.speed_accuracy),
      courseAccuracy: nonNegativeRealOrNull(properties.course_accuracy),
      motion: stringArrayOf(properties.motion),
      batteryLevel: batteryLevelOf(properties.battery_level),
      batteryState: batteryStates.find((state) => state === properties.battery_state) ?? null,
      // Overland sends an empty string when not on Wi-Fi.
      wifi: textOrNull(properties.wifi),
      extra: extraOf(properties, mapped),
    },
  };
}
