import { deviceListResponseSchema } from '@trail/contracts/device';
import { hourText } from '@trail-next/module-tracks/hour-text';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { feature, phone } from './support/phone-kit.ts';
import { ada, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});

type Api = Awaited<ReturnType<typeof startDevices>>;
const countsOf = async (api: Api) =>
  new Map(
    deviceListResponseSchema
      .parse(await (await api.send('GET', '/api/devices', { as: ada })).json())
      .devices.map((device) => [device.id, device.counts]),
  );

/** The former computation: every position of the hour rows of a device, parsed, against the two instants. */
const former = async (api: Api, deviceId: string, since: number[], until: number) => {
  const times = (await api.rows('tracks.trackHour'))
    .filter((row) => row.deviceId === deviceId)
    .flatMap((row) =>
      (JSON.parse(String(row.content)) as { positions: { recordedAt: string }[] }).positions.map(
        (position) => Date.parse(position.recordedAt),
      ),
    );
  return since.map((start) => times.filter((at) => at >= start && at <= until).length);
};

describe('the counts of the device list', () => {
  test('equal the former computation for uploads and for positions that came through the operator, at the edges of every window', async () => {
    current = await startDevices();
    const api = current;
    // 12:20 UTC: neither window starts or ends on the hour; Ada's midnight in Brussels was 23:00 UTC.
    api.now.at = Temporal.Instant.from('2026-12-04T12:20:00Z');
    const times = [
      '2026-12-03T12:19:59Z', // just before the last 24 hours
      '2026-12-03T12:20:00Z', // the first instant of them
      '2026-12-03T22:59:59Z', // just before local midnight
      '2026-12-03T23:00:00Z', // the first instant of today
      '2026-12-04T05:10:00Z',
      '2026-12-04T05:20:00Z',
      '2026-12-04T05:30:00Z',
      '2026-12-04T12:19:59Z',
      '2026-12-04T12:20:00Z', // now
      '2026-12-04T12:20:01Z', // after now
      '2026-12-04T12:59:00Z', // after now, in this hour
      '2026-12-04T13:30:00Z', // in an hour not yet begun
    ];
    const body = { locations: times.map((at) => feature(at)) };
    const phoneOf = await make(api, ada, { name: 'Phone' });
    expect((await phone(api, phoneOf.credentials.accessToken, { body })).status).toBe(200);
    const operated = await make(api, ada, { name: 'Operated' });
    await api.operator.invoke('tracks.ingest', {
      personId: ada as never,
      deviceId: operated.device.id as never,
      payload: JSON.stringify(body),
      receivedAt: api.now.at,
    });

    const since = [Date.parse('2026-12-03T23:00:00Z'), Date.parse('2026-12-03T12:20:00Z')];
    const until = api.now.at.epochMilliseconds;
    const counts = await countsOf(api);
    for (const id of [phoneOf.device.id, operated.device.id]) {
      expect(await former(api, id, since, until)).toEqual([6, 8]);
      expect(counts.get(id)).toMatchObject({ today: 6, last24h: 8 });
    }
    // Every hour row of an upload holds the number of its positions.
    for (const row of await api.rows('tracks.trackHour')) {
      const content = JSON.parse(String(row.content)) as { positions: unknown[] };
      expect(row.positions, String(row.hour)).toBe(content.positions.length);
    }
  });

  test('count an hour that lies wholly in a window by its number, without reading it; an hour from before the number existed is read', async () => {
    current = await startDevices();
    const api = current;
    const { device } = await make(api, ada, { name: 'Phone' });
    const at = (hour: string, minutes: number[]) =>
      minutes.map((minute) => ({
        recordedAt: `${hour}:${String(minute).padStart(2, '0')}:00.000Z`,
      }));
    const hours = [
      // Wholly inside today and the last 24 hours; its text is no JSON: only its number can be used.
      { hour: '2026-12-04T05', content: 'not json at all', positions: 7 },
      // From before the number existed: read.
      {
        hour: '2026-12-04T06',
        content: hourText({
          positions: at('2026-12-04T06', [10, 20]),
          visits: [],
          trips: [],
          events: [],
        }),
      },
    ];
    await api.operator.invoke('tracks.importHours', {
      personId: ada as never,
      deviceId: device.id as never,
      hours: JSON.stringify(hours),
    });
    expect((await countsOf(api)).get(device.id)).toMatchObject({ today: 9, last24h: 9 });
  });
});
