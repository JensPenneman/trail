import { hourText } from '@trail-next/module-tracks/hour-text';
import { Refusal } from './refusal.ts';

type Row = Record<string, unknown>;
type Lists = Record<(typeof recordLists)[keyof typeof recordLists], Row[]>;

/** The limits of one call of the shadow's commands. */
const callLimits = { hours: 168, hourBytes: 4 * 1024 * 1024, rows: 500, deliveries: 1000 };

const newLists = (): Lists => ({ positions: [], visits: [], trips: [], events: [] });

export type { Row };

/** Where a call goes: the command of the shadow, or (in the check-only run) nowhere. */
export type Send = (action: string, input: Row) => Promise<unknown>;

/** The four kinds of record that make up an hour row, and the list of the hour each goes into. */
export const recordLists = {
  position: 'positions',
  visit: 'visits',
  trip: 'trips',
  event: 'events',
} as const;

/** How many records of each kind went into hour rows. */
export type Placed = Record<keyof typeof recordLists, number>;

/** What the calls and the hour rows came to. */
export interface Stats {
  calls: number;
  hourRows: number;
  largestHourRecords: number;
  largestHourBytes: number;
}

/**
 * The hour rows of the devices, one device at a time: the records of a device come in the order of
 * their UTC hour, an hour is closed when the next begins, and the closed hours go out as one call of
 * `tracks.importHours` (168 hours or 4 MiB at most). A device or an hour met again is refused.
 */
export function deviceHours(call: Send, placed: Placed, stats: Stats) {
  const finished = new Set<string>();
  let device:
    | {
        id: string;
        personId: string;
        hour?: string;
        pending: Row[];
        bytes: number;
        lists: Lists;
      }
    | undefined;

  const sendHours = async () => {
    if (device === undefined || device.pending.length === 0) return;
    await call('tracks.importHours', {
      personId: device.personId,
      deviceId: device.id,
      hours: JSON.stringify(device.pending),
    });
    device.pending = [];
    device.bytes = 0;
  };
  const closeHour = async () => {
    if (device?.hour === undefined) return;
    const content = hourText(device.lists);
    const size = Buffer.byteLength(content);
    const records = Object.values(device.lists).reduce((sum, list) => sum + list.length, 0);
    for (const [kind, list] of Object.entries(recordLists)) {
      placed[kind as keyof Placed] += device.lists[list].length;
    }
    stats.hourRows += 1;
    stats.largestHourRecords = Math.max(stats.largestHourRecords, records);
    stats.largestHourBytes = Math.max(stats.largestHourBytes, size);
    if (
      device.pending.length >= callLimits.hours ||
      (device.pending.length > 0 && device.bytes + size > callLimits.hourBytes)
    ) {
      await sendHours();
    }
    device.pending.push({ hour: device.hour, content });
    device.bytes += size;
    device.lists = newLists();
  };

  /** Ends the device that is open, if one is: its last hour and every hour not yet sent go out. */
  const close = async () => {
    if (device === undefined) return;
    await closeHour();
    await sendHours();
    finished.add(device.id);
    device = undefined;
  };
  /** Puts a record into the hour `hour` (`2025-03-01T08`) of a device. */
  const add = async (
    kind: keyof Placed,
    deviceId: string,
    personId: string,
    hour: string,
    record: Row,
    at: ConstructorParameters<typeof Refusal>[1],
  ) => {
    if (device?.id !== deviceId) {
      await close();
      if (finished.has(deviceId)) throw new Refusal('device_again', at);
      device = { id: deviceId, personId, pending: [], bytes: 0, lists: newLists() };
    }
    if (device.hour !== hour) {
      if (device.hour !== undefined && hour < device.hour) throw new Refusal('hour_again', at);
      await closeHour();
      device.hour = hour;
    }
    device.lists[recordLists[kind]].push(record);
  };
  return { add, close };
}

/** Rows kept per person until 500 are there, then sent as one call of `action`. */
export function rowBatches(action: string, call: Send) {
  const byPerson = new Map<string, Row[]>();
  const flush = async (personId?: string) => {
    for (const [person, rows] of byPerson) {
      if (personId !== undefined && person !== personId) continue;
      await call(action, { personId: person, rows: JSON.stringify(rows) });
      byPerson.delete(person);
    }
  };
  const add = async (personId: string, row: Row) => {
    const rows = byPerson.get(personId) ?? [];
    rows.push(row);
    byPerson.set(personId, rows);
    if (rows.length >= callLimits.rows) await flush(personId);
  };
  return { add, flush: () => flush() };
}

/** Delivery rows (the outbox lines), sent as `tracks.importDeliveries` 1,000 at a time. */
export function deliveryBatches(call: Send) {
  let rows: Row[] = [];
  const send = async () => {
    if (rows.length === 0) return;
    await call('tracks.importDeliveries', { rows: JSON.stringify(rows) });
    rows = [];
  };
  const add = async (row: Row) => {
    rows.push(row);
    if (rows.length >= callLimits.deliveries) await send();
  };
  return { add, send };
}
