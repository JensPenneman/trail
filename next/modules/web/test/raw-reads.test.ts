import { locationsPageSchema } from '@trail/contracts/location';
import { activityResponseSchema } from '@trail/contracts/stats';
import { tripsResponseSchema } from '@trail/contracts/trip';
import { visitsResponseSchema } from '@trail/contracts/visit';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { importRecords, jsonOf, position, trip, visit } from './support/raw-kit.ts';
import { ada, bob, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async () => {
  current = await startDevices();
  return current;
};
const get = (
  api: Awaited<ReturnType<typeof startDevices>>,
  path: string,
  as: string | null = ada,
) => api.send('GET', path, as === null ? {} : { as });
const day = '2026-12-03T00:00:00.000Z';
const nextDay = '2026-12-04T00:00:00.000Z';

describe('the raw points', () => {
  test('are newest first, a page of `limit` with the time of the last as cursor, across hours', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const times = [
      '2026-12-04T11:59:00.000Z',
      '2026-12-04T11:10:00.000Z',
      '2026-12-04T09:30:00.000Z',
      '2026-12-02T08:00:00.000Z',
      '2026-12-02T07:00:00.000Z',
    ];
    await importRecords(api, ada, device.id, {
      positions: times.map((at, index) => position(at, { speed: index, extra: { id: index } })),
    });
    const first = locationsPageSchema.parse(
      await jsonOf(await get(api, `/api/locations?deviceId=${device.id}&limit=2`)),
    );
    expect(first.items.map((row) => row.recordedAt)).toEqual(times.slice(0, 2));
    expect(first.nextCursor).toBe(times[1]);
    expect(first.items[0]).toMatchObject({ speed: 0, accuracy: 10, extra: { id: 0 }, motion: [] });
    const second = locationsPageSchema.parse(
      await jsonOf(
        await get(api, `/api/locations?deviceId=${device.id}&limit=2&before=${first.nextCursor}`),
      ),
    );
    expect(second.items.map((row) => row.recordedAt)).toEqual(times.slice(2, 4));
    const third = locationsPageSchema.parse(
      await jsonOf(
        await get(api, `/api/locations?deviceId=${device.id}&limit=2&before=${second.nextCursor}`),
      ),
    );
    expect(third).toMatchObject({ nextCursor: null });
    expect(third.items.map((row) => row.recordedAt)).toEqual(times.slice(4));
    const exact = locationsPageSchema.parse(
      await jsonOf(await get(api, `/api/locations?deviceId=${device.id}&limit=5`)),
    );
    expect(exact.nextCursor).toBeNull();
    expect(exact.items).toHaveLength(5);
  });

  test('a device without points has an empty page; limits are 1 to 500', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const page = locationsPageSchema.parse(
      await jsonOf(await get(api, `/api/locations?deviceId=${device.id}`)),
    );
    expect(page).toEqual({ items: [], nextCursor: null });
    for (const limit of ['0', '501', 'x']) {
      expect((await get(api, `/api/locations?deviceId=${device.id}&limit=${limit}`)).status).toBe(
        400,
      );
    }
    expect((await get(api, '/api/locations')).status).toBe(400);
  });
});

describe('visits and trips', () => {
  test('visits touching the range, the arrival and the departure report merged, in order of arrival', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    await importRecords(api, ada, device.id, {
      visits: [
        // One stay at home: the report of arrival, then of departure.
        visit('2026-12-03T08:00:00.000Z', { arrivedAt: '2026-12-03T07:55:00.000Z' }),
        visit('2026-12-03T09:00:00.000Z', {
          arrivedAt: '2026-12-03T07:55:00.000Z',
          departedAt: '2026-12-03T08:58:00.000Z',
        }),
        // A stay that began two days before the range and ended after it (its departure is reported later).
        visit('2026-12-01T10:00:00.000Z', { arrivedAt: '2026-12-01T09:50:00.000Z' }),
        visit('2026-12-04T09:00:00.000Z', {
          arrivedAt: '2026-12-01T09:50:00.000Z',
          departedAt: '2026-12-04T08:58:00.000Z',
        }),
        // Out of the range.
        visit('2026-12-05T10:00:00.000Z', { arrivedAt: '2026-12-05T09:50:00.000Z' }),
        visit('2026-11-20T10:00:00.000Z', {
          arrivedAt: '2026-11-20T09:50:00.000Z',
          departedAt: '2026-11-20T10:30:00.000Z',
        }),
      ],
    });
    const answer = await get(api, `/api/visits?from=${day}&to=${nextDay}`);
    const { visits } = visitsResponseSchema.parse(await answer.json());
    expect(visits.map((one) => [one.arrivedAt, one.departedAt])).toEqual([
      ['2026-12-01T09:50:00.000Z', '2026-12-04T08:58:00.000Z'],
      ['2026-12-03T07:55:00.000Z', '2026-12-03T08:58:00.000Z'],
    ]);
    expect(visits[0]).toMatchObject({ deviceId: device.id, accuracy: 20, lat: 51.05 });
  });

  test('trips overlapping the range, one that ends at `from` too, in order of start', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    await importRecords(api, ada, device.id, {
      trips: [
        trip('2026-12-03T10:00:00.000Z', '2026-12-03T10:30:00.000Z', { mode: 'bicycle', steps: 5 }),
        trip('2026-12-02T23:00:00.000Z', day, { mode: 'car' }),
        trip('2026-12-02T22:00:00.000Z', '2026-12-02T22:59:59.999Z'),
        trip(nextDay, '2026-12-04T01:00:00.000Z'),
        trip('2026-12-03T23:30:00.000Z', '2026-12-04T02:00:00.000Z', {
          stoppedAutomatically: true,
        }),
      ],
    });
    const { trips } = tripsResponseSchema.parse(
      await jsonOf(await get(api, `/api/trips?from=${day}&to=${nextDay}`)),
    );
    expect(trips.map((one) => [one.startedAt, one.mode])).toEqual([
      ['2026-12-02T23:00:00.000Z', 'car'],
      ['2026-12-03T10:00:00.000Z', 'bicycle'],
      ['2026-12-03T23:30:00.000Z', 'walk'],
    ]);
    expect(trips[1]).toMatchObject({
      steps: 5,
      distanceM: 120,
      durationS: 60,
      stoppedAutomatically: false,
    });
    expect(trips[2]?.stoppedAutomatically).toBe(true);
    expect((await get(api, `/api/trips?from=${day}&to=2028-02-01T00:00:00.000Z`)).status).toBe(400);
  });
});

describe('the activity', () => {
  test('is every hour of every device with zeros, oldest first, uploads from the log, for the hours asked', async () => {
    const api = await started();
    const one = await make(api, ada, { name: 'One' });
    const two = await make(api, ada, { name: 'Two' });
    // Now is 2026-12-04T12:00:00Z.
    await importRecords(api, ada, one.device.id, {
      positions: [
        position('2026-12-04T12:10:00.000Z'),
        position('2026-12-04T12:20:00.000Z'),
        position('2026-12-04T10:05:00.000Z'),
        position('2026-12-04T08:05:00.000Z'),
      ],
    });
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
        [
          '2026-12-04T12:01:00Z',
          '2026-12-04T12:30:00Z',
          '2026-12-04T11:59:59Z',
          '2026-12-04T09:00:00Z',
        ].map((receivedAt, at) => ({
          sourceLogId: 1 + at,
          deviceId: two.device.id,
          receivedAt,
          counts,
        })),
      ),
    });
    const answer = await get(api, '/api/stats/activity?hours=3');
    const body = activityResponseSchema.parse(await answer.json());
    expect(body.from).toBe('2026-12-04T10:00:00.000Z');
    expect(body.to).toBe('2026-12-04T13:00:00.000Z');
    expect(
      body.buckets.map((b) => [
        b.start.slice(11, 13),
        b.deviceId === one.device.id ? 1 : 2,
        b.recorded,
        b.uploads,
      ]),
    ).toEqual([
      ['10', 1, 1, 0],
      ['10', 2, 0, 0],
      ['11', 1, 0, 0],
      ['11', 2, 0, 1],
      ['12', 1, 2, 0],
      ['12', 2, 0, 2],
    ]);
    const defaults = activityResponseSchema.parse(
      await jsonOf(await get(api, '/api/stats/activity')),
    );
    expect(defaults.buckets).toHaveLength(96);
    const named = activityResponseSchema.parse(
      await jsonOf(await get(api, `/api/stats/activity?hours=2&deviceIds=${two.device.id}`)),
    );
    expect(named.buckets).toHaveLength(2);
    for (const hours of ['0', '169', 'x']) {
      expect((await get(api, `/api/stats/activity?hours=${hours}`)).status).toBe(400);
    }
  });

  test('a person with no device has no buckets but the hours', async () => {
    const api = await started();
    const body = activityResponseSchema.parse(
      await jsonOf(await get(api, '/api/stats/activity?hours=2', bob)),
    );
    expect(body).toEqual({
      from: '2026-12-04T11:00:00.000Z',
      to: '2026-12-04T13:00:00.000Z',
      buckets: [],
    });
  });
});
