import { doubleText } from './double-text.ts';
import { float4Of } from './float4-of.ts';
import type { Stored } from './hour-content.ts';
import { jsonbText } from './jsonb-text.ts';

/** How a member of a record is written: the comparer's note (section 2) says each in SQL; these are the same in TypeScript. */
const writers = {
  instant: (value: unknown) => String(Date.parse(String(value))),
  double: (value: unknown) => doubleText(Number(value)),
  real: (value: unknown) => doubleText(float4Of(Number(value))),
  integer: String,
  boolean: String,
  text: String,
  json: jsonbText,
};

/** The members of each kind of record, in the order and as the type of the canonical record text. */
const members = {
  positions:
    'recordedAt:instant lat:double lon:double altitude:real speed:real course:real horizontalAccuracy:real verticalAccuracy:real speedAccuracy:real courseAccuracy:real motion:json batteryLevel:real batteryState:text wifi:text extra:json',
  visits:
    'recordedAt:instant arrivedAt:instant departedAt:instant lat:double lon:double horizontalAccuracy:real extra:json',
  trips:
    'startedAt:instant endedAt:instant mode:text distanceM:double durationS:double steps:integer stoppedAutomatically:boolean startLocation:json endLocation:json extra:json',
  events: 'recordedAt:instant action:text lat:double lon:double extra:json',
} as const;

const specs = Object.fromEntries(
  Object.entries(members).map(([kind, list]) => [
    kind,
    list.split(' ').map((member) => member.split(':') as [string, keyof typeof writers]),
  ]),
) as Record<Kind, [string, keyof typeof writers][]>;

/** The text of one member: null for a missing or null member (and a JSON null). */
const memberText = (record: Stored, name: string, type: keyof typeof writers) => {
  const value = record[name];
  return value === undefined || value === null ? null : writers[type](value);
};

/** The canonical text of one record: a JSON array of its members' texts (or null), the elements separated by ", ". */
export const recordText = (kind: Kind, record: Stored): string =>
  `[${specs[kind]
    .map(([name, type]) => memberText(record, name, type))
    .map((text) => (text === null ? 'null' : JSON.stringify(text)))
    .join(', ')}]`;

/** A kind of record: the name of its list in an hour row. */
export type Kind = keyof typeof members;
