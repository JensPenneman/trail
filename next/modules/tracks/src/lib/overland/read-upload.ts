import { asRecord } from './as-record.ts';
import { normaliseEvent } from './normalise-event.ts';
import { normalisePosition } from './normalise-position.ts';
import { normaliseTrip } from './normalise-trip.ts';
import { normaliseVisit } from './normalise-visit.ts';
import type { DeviceEvent, Position, Trip, Visit } from './records.ts';
import { storableJson } from './storable-json.ts';
import { storableText } from './storable-text.ts';

/** Upper bound on records per upload; Overland's largest batch setting is 1000. */
const maxRecords = 5000;
/** A dead-letter record is kept as sent, or as a short preview when it is large. */
const maxRejectChars = 16_384;
const refusedReason = 'refused by the database (SQLSTATE 22009)';

/** Whether production's database refuses the trip: it takes no end in the year 10000 or later. */
const refusedByDatabase = (trip: Trip): boolean => trip.endedAt.getUTCFullYear() > 9999;

/** A rejected record as the dead letter keeps it: made storable, and cut to a preview when large. */
function deadLetterRecord(record: unknown): unknown {
  const storable = storableJson(record);
  const json = JSON.stringify(storable) ?? 'null';
  return json.length <= maxRejectChars
    ? storable
    : { truncated: true, preview: storableText(json.slice(0, 2000)) };
}

/** The first record of each key, or the last one: the value that stays at the position of the first. */
function unique<T>(items: readonly T[], keyOf: (item: T) => string | number, first: boolean): T[] {
  const byKey = new Map<string | number, T>();
  for (const item of items) {
    if (!first || !byKey.has(keyOf(item))) byKey.set(keyOf(item), item);
  }
  return [...byKey.values()];
}

/** An Overland upload split into what is stored, as production's reader reads it. */
export interface Upload {
  readonly records: number;
  /** Valid location records, repeats within the upload included. */
  readonly locationRecords: number;
  readonly positions: readonly Position[];
  readonly visits: readonly Visit[];
  readonly trips: readonly Trip[];
  readonly events: readonly DeviceEvent[];
  readonly rejects: readonly { readonly reason: string; readonly record: unknown }[];
}

/**
 * What an upload's text holds, or null when it is no Overland upload (not JSON, no `locations`
 * array, more than 5,000 records). Visits have `action: "visit"`, trips `type: "trip"`, any other
 * string `action` is a log event, everything else a location point. Production stores an upload
 * all at once, where the later of two records with one key stays. If its database refuses a value
 * of what is left (a trip that ends in the year 10000 or later), it stores the upload record by
 * record instead, where the first of a key stays and each refused record is a reject: so does this.
 */
export function readUpload(text: string, receivedAt: Date): Upload | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const locations = asRecord(body)?.locations;
  if (!Array.isArray(locations) || locations.length > maxRecords) return null;

  const positions: Position[] = [];
  const visits: Visit[] = [];
  const trips: { value: Trip; index: number }[] = [];
  const events: DeviceEvent[] = [];
  const rejects: { index: number; reason: string }[] = [];
  let locationRecords = 0;
  for (const [index, record] of (locations as unknown[]).entries()) {
    const properties = asRecord(asRecord(record)?.properties);
    if (properties?.action === 'visit') {
      const result = normaliseVisit(record, receivedAt);
      if (result.ok) visits.push(result.value);
      else rejects.push({ index, reason: result.reason });
    } else if (properties?.type === 'trip') {
      const result = normaliseTrip(record, receivedAt);
      if (result.ok) trips.push({ value: result.value, index });
      else rejects.push({ index, reason: result.reason });
    } else if (typeof properties?.action === 'string') {
      const result = normaliseEvent(record, receivedAt);
      if (result.ok) events.push(result.value);
      else rejects.push({ index, reason: result.reason });
    } else {
      const result = normalisePosition(record, receivedAt);
      if (result.ok) {
        locationRecords += 1;
        positions.push(result.value);
      } else rejects.push({ index, reason: result.reason });
    }
  }
  const tripKey = (trip: Trip) => trip.startedAt.getTime();
  const refused = unique(
    trips.map(({ value }) => value),
    tripKey,
    false,
  ).some(refusedByDatabase);
  if (refused) {
    for (const { value, index } of trips) {
      if (refusedByDatabase(value)) rejects.push({ index, reason: refusedReason });
    }
  }
  return {
    records: locations.length,
    locationRecords,
    positions: unique(positions, (position) => position.recordedAt.getTime(), true),
    visits: unique(visits, (visit) => visit.recordedAt.getTime(), refused),
    trips: unique(
      trips.map(({ value }) => value).filter((trip) => !(refused && refusedByDatabase(trip))),
      tripKey,
      refused,
    ),
    events: unique(events, (event) => `${event.recordedAt.getTime()}|${event.action}`, refused),
    rejects: rejects
      .sort((a, b) => a.index - b.index)
      .map(({ index, reason }) => ({ reason, record: deadLetterRecord(locations[index]) })),
  };
}
