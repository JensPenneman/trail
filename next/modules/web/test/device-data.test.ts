import { sha256 } from '@keelwerk/core/crypto';
import { findPlaintext } from '@keelwerk/testing';
import { deviceListResponseSchema, deviceResponseSchema } from '@trail/contracts/device';
import { ingestLogResponseSchema } from '@trail/contracts/ingestLog';
import { hourText } from '@trail-next/module-tracks/hour-text';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { ada, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async () => {
  current = await startDevices();
  return current;
};

describe('the counts, the log and the delete', () => {
  /** An hour row of a device with positions at the given instants. */
  const hours = (positions: string[]) => {
    const byHour = new Map<string, string[]>();
    for (const at of positions)
      byHour.set(at.slice(0, 13), [...(byHour.get(at.slice(0, 13)) ?? []), at]);
    return JSON.stringify(
      [...byHour].map(([hour, times]) => ({
        hour,
        content: hourText({
          positions: times.map((recordedAt) => ({ recordedAt })),
          visits: [],
          trips: [],
          events: [],
        }),
      })),
    );
  };
  const importHours = (
    api: Awaited<ReturnType<typeof startDevices>>,
    device: string,
    positions: string[],
  ) =>
    api.operator.invoke('tracks.importHours', {
      personId: ada as never,
      deviceId: device as never,
      hours: hours(positions),
    });

  test("the summary counts the points since local midnight in the person's zone and of the last 24 hours", async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    // Now is 12:00 UTC; midnight in Brussels was 23:00 UTC the day before.
    await importHours(api, device.id, [
      '2026-12-03T11:00:00.000Z', // 25 hours ago: neither
      '2026-12-03T22:30:00.000Z', // yesterday, within 24 hours
      '2026-12-04T00:30:00.000Z', // today
      '2026-12-04T11:59:00.000Z', // today
      '2026-12-04T12:30:00.000Z', // after now: neither
    ]);
    const got = await api.send('GET', `/api/devices/${device.id}`, { as: ada });
    expect(deviceResponseSchema.parse(await got.json()).device.counts).toEqual({
      today: 2,
      last24h: 3,
      total: 0,
    });
    const listed = await api.send('GET', '/api/devices', { as: ada });
    expect(deviceListResponseSchema.parse(await listed.json()).devices[0]?.counts).toMatchObject({
      today: 2,
      last24h: 3,
    });
  });

  test('the ingest log is newest first, as long as asked and parses; the limit is 1 to 200', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const counts = {
      records: 1,
      locations: 1,
      duplicates: 0,
      visits: 0,
      trips: 0,
      events: 0,
      rejected: 0,
    };
    const at = [
      '2026-12-04T10:00:00Z',
      '2026-12-04T11:00:00Z',
      '2026-12-02T09:00:00Z',
      '2026-11-20T09:00:00Z',
    ];
    await api.operator.invoke('tracks.importLogEntries', {
      personId: ada as never,
      rows: JSON.stringify(
        at.map((receivedAt, at) => ({
          sourceLogId: 100 + at,
          deviceId: device.id,
          receivedAt,
          counts:
            at === 0
              ? { ...counts, source: 'overland', durationMs: 12, userAgent: 'Overland/1' }
              : counts,
        })),
      ),
    });
    const all = ingestLogResponseSchema.parse(
      await (await api.send('GET', `/api/devices/${device.id}/ingest-log`, { as: ada })).json(),
    );
    expect(all.entries.map((entry) => entry.receivedAt)).toEqual([
      '2026-12-04T11:00:00Z',
      '2026-12-04T10:00:00Z',
      '2026-12-02T09:00:00Z',
      '2026-11-20T09:00:00Z',
    ]);
    expect(all.entries[1]).toMatchObject({
      id: '100',
      source: 'overland',
      durationMs: 12,
      userAgent: 'Overland/1',
    });
    expect(all.entries[0]).toMatchObject({ source: 'overland', durationMs: 0, userAgent: null });
    const two = await api.send('GET', `/api/devices/${device.id}/ingest-log?limit=2`, { as: ada });
    expect(ingestLogResponseSchema.parse(await two.json()).entries).toHaveLength(2);
    for (const limit of ['0', '201', 'x']) {
      const bad = await api.send('GET', `/api/devices/${device.id}/ingest-log?limit=${limit}`, {
        as: ada,
      });
      expect(bad.status).toBe(400);
    }
  });

  test("a delete removes the device and, once the jobs ran, every row of it in tracks, and leaves the person's other device alone", async () => {
    const api = await started();
    const gone = await make(api, ada, { name: 'Gone Canary Device' });
    const kept = await make(api, ada, { name: 'Kept' });
    await importHours(api, gone.device.id, ['2026-12-04T10:00:00.000Z']);
    await importHours(api, kept.device.id, ['2026-12-04T10:00:00.000Z']);
    const counts = {
      records: 1,
      locations: 1,
      duplicates: 0,
      visits: 0,
      trips: 0,
      events: 0,
      rejected: 0,
    };
    await api.operator.invoke('tracks.importLogEntries', {
      personId: ada as never,
      rows: JSON.stringify(
        [gone.device.id, kept.device.id].map((deviceId, at) => ({
          sourceLogId: at + 1,
          deviceId,
          receivedAt: '2026-12-04T10:00:00Z',
          counts,
        })),
      ),
    });
    await api.operator.invoke('tracks.importRejects', {
      personId: ada as never,
      rows: JSON.stringify([
        {
          deviceId: gone.device.id,
          reason: 'broken',
          record: '{}',
          receivedAt: '2026-12-04T10:00:00Z',
        },
      ]),
    });
    expect((await api.send('DELETE', `/api/devices/${gone.device.id}`, { as: ada })).status).toBe(
      204,
    );
    expect((await api.send('GET', `/api/devices/${gone.device.id}`, { as: ada })).status).toBe(404);
    await api.runtime.drainJobs();
    for (const entity of ['tracks.trackHour', 'tracks.logEntry', 'tracks.reject'] as const) {
      const rows = await api.rows(entity);
      expect(rows.filter((row) => row.deviceId === gone.device.id)).toEqual([]);
    }
    // What was archived holds no value any more.
    const archived = await api.rows('tracks.logEntry', true);
    expect(
      archived
        .filter((row) => row.deviceId === gone.device.id)
        .map((row) => [row.counts, row.receivedAt, row.day]),
    ).toEqual([['', undefined, undefined]]);
    expect(
      (await api.rows('tracks.trackHour', true))
        .filter((row) => row.deviceId === gone.device.id)
        .map((row) => row.content),
    ).toEqual(['']);
    expect(
      (await api.rows('tracks.trackHour')).filter((row) => row.deviceId === kept.device.id),
    ).toHaveLength(1);
    expect(
      (await api.rows('tracks.logEntry')).filter((row) => row.deviceId === kept.device.id),
    ).toHaveLength(1);
    // The deleted device's token hash, name and key are gone from the store with it.
    const dump = await api.dump();
    expect(
      findPlaintext(dump, [sha256(gone.credentials.accessToken), 'Gone Canary Device']),
    ).toEqual([]);
    const listed = await api.send('GET', '/api/devices', { as: ada });
    expect(
      deviceListResponseSchema.parse(await listed.json()).devices.map((item) => item.name),
    ).toEqual(['Kept']);
  });
});
