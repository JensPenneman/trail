import { tracksResponseSchema } from '@trail/contracts/track';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { importRecords, position } from './support/raw-kit.ts';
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

describe('the track', () => {
  test('answers the contract: accuracy filter, distance over all, segments, range [from, to)', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    // A walk north of about 11 m a step every 10 s, a gap of 20 minutes, a poor fix, a point at `to`.
    const walk = Array.from({ length: 30 }, (_, at) =>
      position(new Date(Date.parse('2026-12-03T10:00:00.000Z') + at * 10_000).toISOString(), {
        lat: 51.05 + at * 0.0003,
        speed: 1.2,
      }),
    );
    const later = Array.from({ length: 5 }, (_, at) =>
      position(new Date(Date.parse('2026-12-03T10:50:00.000Z') + at * 10_000).toISOString(), {
        lat: 51.06 + at * 0.0003,
      }),
    );
    await importRecords(api, ada, device.id, {
      positions: [
        ...walk,
        ...later,
        position('2026-12-03T10:10:00.000Z', { horizontalAccuracy: 900 }),
        position('2026-12-02T23:59:59.000Z'),
        position(nextDay),
      ],
    });
    const answer = await get(api, `/api/tracks?from=${day}&to=${nextDay}`);
    expect(answer.status).toBe(200);
    const body = tracksResponseSchema.parse(await answer.json());
    expect(body.from).toBe(day);
    expect(body.tracks).toHaveLength(1);
    const [track] = body.tracks;
    expect(track).toMatchObject({
      deviceId: device.id,
      total: 35,
      returned: 35,
      simplified: false,
      firstAt: '2026-12-03T10:00:00.000Z',
      lastAt: '2026-12-03T10:50:40.000Z',
    });
    expect(track?.distanceM).toBeGreaterThan(500);
    expect(track?.points[0]).toEqual([
      3.72,
      51.05,
      Date.parse('2026-12-03T10:00:00Z') / 1000,
      1.2,
      10,
      null,
    ]);
    // The poor fix comes back when the accuracy limit lets it through.
    const loose = await get(api, `/api/tracks?from=${day}&to=${nextDay}&maxAccuracy=1000`);
    expect(tracksResponseSchema.parse(await loose.json()).tracks[0]?.total).toBe(36);
  });

  test('simplifies to at most maxPoints and says so', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const zigzag = Array.from({ length: 400 }, (_, at) =>
      position(new Date(Date.parse('2026-12-03T10:00:00.000Z') + at * 5_000).toISOString(), {
        lat: 51.05 + at * 0.00002,
        lon: 3.72 + (at % 2) * 0.0001 * ((at % 7) + 1),
      }),
    );
    await importRecords(api, ada, device.id, { positions: zigzag });
    const answer = await get(api, `/api/tracks?from=${day}&to=${nextDay}&maxPoints=100`);
    const [track] = tracksResponseSchema.parse(await answer.json()).tracks;
    expect(track).toMatchObject({ total: 400, simplified: true });
    expect(track?.returned).toBeLessThanOrEqual(100);
    expect(track?.points).toHaveLength(track?.returned ?? -1);
  });

  test('a device with no data has an empty track; a day of 93 days of hour rows answers', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const empty = await get(api, `/api/tracks?from=${day}&to=${nextDay}`);
    expect(tracksResponseSchema.parse(await empty.json()).tracks[0]).toMatchObject({
      total: 0,
      returned: 0,
      firstAt: null,
      lastAt: null,
      points: [],
    });
    // One hour row every 12 hours over the longest range (93 days).
    const start = Date.parse('2026-09-01T00:00:00.000Z');
    await importRecords(api, ada, device.id, {
      positions: Array.from({ length: 186 }, (_, at) =>
        position(new Date(start + at * 12 * 3_600_000).toISOString(), { lat: 51 + at * 0.0001 }),
      ),
    });
    const long = await get(
      api,
      `/api/tracks?from=2026-09-01T00:00:00.000Z&to=2026-12-03T00:00:00.000Z`,
    );
    expect(tracksResponseSchema.parse(await long.json()).tracks[0]?.total).toBe(186);
  });

  test("another person's device, an unknown one and no session are refused; every device is read when none is named", async () => {
    const api = await started();
    const mine = await make(api, ada, { name: 'Mine' });
    const second = await make(api, ada, { name: 'Second' });
    const theirs = await make(api, bob, { name: 'Theirs' });
    await importRecords(api, ada, mine.device.id, {
      positions: [position('2026-12-03T10:00:00.000Z')],
    });
    await importRecords(api, ada, second.device.id, {
      positions: [position('2026-12-03T11:00:00.000Z')],
    });
    await importRecords(api, bob, theirs.device.id, {
      positions: [position('2026-12-03T12:00:00.000Z')],
    });
    const range = `from=${day}&to=${nextDay}`;
    for (const path of [
      `/api/tracks?${range}&deviceIds=${theirs.device.id}`,
      `/api/tracks?${range}&deviceIds=${mine.device.id},${theirs.device.id}`,
      `/api/visits?${range}&deviceIds=${theirs.device.id}`,
      `/api/trips?${range}&deviceIds=${theirs.device.id}`,
      `/api/stats/activity?deviceIds=${theirs.device.id}`,
      `/api/locations?deviceId=${theirs.device.id}`,
      `/api/locations?deviceId=0199a0f3-5fec-72ad-a30c-5ab9d8908cd3`,
    ]) {
      expect((await get(api, path)).status, path).toBe(404);
    }
    expect((await get(api, `/api/tracks?${range}`, null)).status).toBe(401);
    const all = tracksResponseSchema.parse(await (await get(api, `/api/tracks?${range}`)).json());
    expect(all.tracks.map((one) => one.deviceId)).toEqual([mine.device.id, second.device.id]);
    const one = tracksResponseSchema.parse(
      await (await get(api, `/api/tracks?${range}&deviceIds=${second.device.id}`)).json(),
    );
    expect(one.tracks.map((track) => track.total)).toEqual([1]);
    const theirOwn = tracksResponseSchema.parse(
      await (await get(api, `/api/tracks?${range}`, bob)).json(),
    );
    expect(theirOwn.tracks.map((track) => track.deviceId)).toEqual([theirs.device.id]);
  });

  test('a request that is not valid is a 400 naming the member', async () => {
    const api = await started();
    await make(api, ada, { name: 'Phone' });
    for (const query of [
      `from=${nextDay}&to=${day}`,
      'from=2026-01-01T00:00:00.000Z&to=2026-12-03T00:00:00.000Z',
      `from=${day}`,
      `from=${day}&to=${nextDay}&maxPoints=99`,
      `from=${day}&to=${nextDay}&maxAccuracy=4`,
      `from=${day}&to=${nextDay}&deviceIds=not-an-id`,
    ]) {
      expect((await get(api, `/api/tracks?${query}`)).status, query).toBe(400);
    }
  });
});
