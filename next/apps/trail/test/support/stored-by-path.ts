import { at } from './mirror-checks.ts';
import type { Wire } from './sign-message.ts';
import type { Shadow } from './start-shadow.ts';
import { sha256Of } from './upload-message.ts';

/** The members production keeps in `real` columns: the shadow stores a double, the export carries the float4's exact value. */
const realMembers = {
  positions: [
    'altitude',
    'speed',
    'course',
    'horizontalAccuracy',
    'verticalAccuracy',
    'speedAccuracy',
    'courseAccuracy',
    'batteryLevel',
  ],
  visits: ['horizontalAccuracy'],
};

/** An hour's content as the live path stores it, with its real members read as production's `real` columns hold them (the one declared difference). */
export function asFloat4(content: string): string {
  const hour = JSON.parse(content) as Record<string, Record<string, unknown>[]>;
  for (const [list, members] of Object.entries(realMembers)) {
    for (const record of hour[list] ?? []) {
      for (const member of members) {
        if (typeof record[member] === 'number') record[member] = Math.fround(record[member]);
      }
    }
  }
  return JSON.stringify(hour);
}

/** What the shadow holds of the data path, in a form two shadows compare: hours by device and hour (live ones only), rejects and log entries. */
export async function storedBy(shadow: Shadow, text: (content: string) => string = (c) => c) {
  const hours = await shadow.rows('tracks.trackHour');
  const rejects = await shadow.rows('tracks.reject');
  const entries = await shadow.rows('tracks.logEntry');
  return {
    hours: Object.fromEntries(
      hours.map((row) => [`${row.deviceId} ${row.hour}`, text(String(row.content))]),
    ),
    rejects: rejects
      .map((row) => [row.deviceId, String(row.receivedAt), row.reason, row.record])
      .sort(),
    logs: entries
      .map((row) => [row.deviceId, row.sourceLogId, String(row.receivedAt), row.counts])
      .sort(),
  };
}

/** The signed-message members of an outbox row of the export's uploads, as production sends it. */
export const wireOfRow = (row: Record<string, string | number | null>): Wire =>
  ({
    keyId: 'test-key-1',
    sentAt: at(-60_000),
    outboxId: row.outboxId,
    kind: row.kind,
    personId: row.personId,
    deviceId: row.deviceId,
    protocol: row.protocol,
    payload: row.payload,
    receivedAt: row.receivedAt,
    productionLogId: row.productionLogId,
    answerSha256: row.answerSha256,
    rangeFrom: row.rangeFrom,
    rangeTo: row.rangeTo,
  }) as Wire;

/** The answer digest of production's `ok` answer: what a made-up later upload carries. */
export const okDigest = sha256Of('{"result":"ok"}');
