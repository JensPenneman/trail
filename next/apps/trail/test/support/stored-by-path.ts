import type { Shadow } from './start-shadow.ts';

/** The members the import stores as a double and an upload stores as the float4 value of the same number. */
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

/** An hour's content as the upload path stores it, with its real members read as production's `real` columns hold them (the one declared difference). */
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

/** What the tenant holds of the data path, in a form two tenants compare: hours by device and hour, rejects and log entries. */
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
    logs: entries.map((row) => [row.deviceId, String(row.receivedAt), row.counts]).sort(),
  };
}
