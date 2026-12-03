import { createHash, randomUUID } from 'node:crypto';
import { hourText } from '@trail-next/module-tracks/hour-text';
import { messageMac } from '@trail-next/module-tracks/message-mac';
import type { Invoke } from './operator.ts';

interface Ids {
  readonly personId: string;
  readonly deviceId: string;
  readonly otherDeviceId: string;
}

const day = '2026-01-01';
/** The hour of the person's seeded row; the ingests go into the three after it. */
const seededHour = `${day}T09`;

/** The id production sends with the proof's key (the proof's backend holds the key under it). */
export const proofKeyId = 'proof-key';

/** The Wi-Fi name every record of the proof holds: the runner finds it in no line of the app's log. */
export const canary = 'trail-proof-canary';

/** The made-up person of the proof, and its two devices. */
export const madeUpIds = () => ({
  personId: randomUUID(),
  deviceId: randomUUID(),
  otherDeviceId: randomUUID(),
});

/** The person, its two devices and one hour row of the first device, as the seed import makes them (mark 0). */
export async function importMadeUp(invoke: Invoke, ids: Ids) {
  await invoke('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  for (const deviceId of [ids.deviceId, ids.otherDeviceId]) {
    await invoke('devices.importDevice', { deviceId, personId: ids.personId, app: 'overland' });
  }
  const position = {
    recordedAt: `${seededHour}:15:00.000Z`,
    lat: 12.5,
    lon: 22.5,
    ...Object.fromEntries(
      [
        'altitude',
        'speed',
        'course',
        'horizontalAccuracy',
        'verticalAccuracy',
        'speedAccuracy',
        'courseAccuracy',
        'batteryLevel',
        'batteryState',
        'wifi',
        'extra',
      ].map((name) => [name, null]),
    ),
    motion: [],
  };
  const lists = { positions: [position], visits: [], trips: [], events: [] };
  await invoke('tracks.importHours', {
    personId: ids.personId,
    deviceId: ids.deviceId,
    hours: JSON.stringify([{ hour: seededHour, content: hourText(lists) }]),
  });
}

/**
 * The messages production would send for the person, signed with `key`: an upload of three
 * positions in three hours (each with the canary Wi-Fi name), the deletion of the seeded hour, the
 * deletion of the first device, and the person's erasure; each as the body production posts it.
 */
export function proofMessages(key: Uint8Array, ids: Ids, now: Temporal.Instant) {
  const at = (hour: number) => `${day}T${String(hour).padStart(2, '0')}:05:00.000Z`;
  const payload = JSON.stringify({
    locations: [10, 11, 12].map((hour) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [10.5, 20.5] },
      properties: { timestamp: at(hour), wifi: canary },
    })),
  });
  const bare = {
    keyId: proofKeyId,
    sentAt: now.toString({ fractionalSecondDigits: 3 }),
    outboxId: '',
    kind: '',
    personId: ids.personId,
    deviceId: null as string | null,
    protocol: null as string | null,
    payload: null as string | null,
    receivedAt: null as string | null,
    productionLogId: null as number | null,
    answerSha256: null as string | null,
    rangeFrom: null as string | null,
    rangeTo: null as string | null,
  };
  const signed = (wire: Partial<typeof bare>) => {
    const full = { ...bare, outboxId: randomUUID(), ...wire };
    const logId = full.productionLogId === null ? null : String(full.productionLogId);
    return JSON.stringify({
      v: 1,
      ...full,
      mac: messageMac(key, { ...full, productionLogId: logId }),
    });
  };
  return {
    ingest: signed({
      kind: 'ingest',
      deviceId: ids.deviceId,
      protocol: 'overland',
      payload,
      receivedAt: at(13),
      productionLogId: 1,
      answerSha256: createHash('sha256').update('{"result":"ok"}').digest('hex'),
    }),
    deleteRange: signed({
      kind: 'delete_range',
      deviceId: ids.deviceId,
      rangeFrom: `${seededHour}:00:00.000Z`,
      rangeTo: `${day}T10:00:00.000Z`,
    }),
    deleteDevice: signed({ kind: 'delete_device', deviceId: ids.deviceId }),
    erasePerson: signed({ kind: 'erase_person' }),
  };
}
