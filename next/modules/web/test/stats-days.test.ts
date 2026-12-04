import { daysResponseSchema } from '@trail/contracts/stats';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { importRecords, jsonOf, position } from './support/raw-kit.ts';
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
type Api = Awaited<ReturnType<typeof startDevices>>;
const get = (api: Api, path: string, as: string | null = ada) =>
  api.send('GET', path, as === null ? {} : { as });

/** The statistics of a device computed from its hour rows, as the timer of the device does it. */
const refresh = async (api: Api, deviceId: string) => {
  await api.runtime.drainJobs();
  for (let left = 1; left > 0; ) {
    const answer = (await api.operator.invoke('tracks.refreshDays', {
      deviceId: deviceId as never,
    })) as { marksLeft: number };
    left = answer.marksLeft;
  }
};
const queueAndRefresh = async (api: Api, ...deviceIds: string[]) => {
  await api.operator.invoke('tracks.requeueDays', {});
  for (const id of deviceIds) await refresh(api, id);
};

// Ada lives in Brussels (UTC+1 in winter), Bob in Tokyo (UTC+9).
const at = (text: string, changes: Record<string, unknown> = {}) => position(text, changes);

describe('GET /api/stats/days', () => {
  test("answers the contract: the person's zone, days with points only, oldest day first then by device", async () => {
    const api = await started();
    const one = await make(api, ada, { name: 'One' });
    const two = await make(api, ada, { name: 'Two' });
    await importRecords(api, ada, one.device.id, {
      positions: [
        at('2026-12-01T08:00:00.000Z'),
        at('2026-12-01T08:10:00.000Z', { lat: 51.06 }),
        at('2026-12-03T09:00:00.000Z'),
      ],
    });
    await importRecords(api, ada, two.device.id, {
      positions: [at('2026-12-01T09:00:00.000Z'), at('2026-12-03T10:00:00.000Z')],
    });
    // Before the days are computed there are none to show.
    const empty = daysResponseSchema.parse(
      await jsonOf(await get(api, '/api/stats/days?from=2026-12-01&to=2026-12-05')),
    );
    expect(empty).toEqual({ timezone: 'Europe/Brussels', days: [] });

    await queueAndRefresh(api, one.device.id, two.device.id);
    const answer = daysResponseSchema.parse(
      await jsonOf(await get(api, '/api/stats/days?from=2026-12-01&to=2026-12-05')),
    );
    expect(answer.timezone).toBe('Europe/Brussels');
    expect(answer.days.map((day) => [day.date, day.deviceId, day.points])).toEqual(
      [
        ['2026-12-01', one.device.id, 2],
        ['2026-12-01', two.device.id, 1],
        ['2026-12-03', one.device.id, 1],
        ['2026-12-03', two.device.id, 1],
      ].sort(
        (a, b) =>
          Number(String(a[0]) > String(b[0])) - Number(String(a[0]) < String(b[0])) ||
          Number(String(a[1]) > String(b[1])) - Number(String(a[1]) < String(b[1])),
      ),
    );
    const first = answer.days.find(
      (day) => day.deviceId === one.device.id && day.date === '2026-12-01',
    );
    expect(first).toMatchObject({
      firstAt: '2026-12-01T08:00:00.000Z',
      lastAt: '2026-12-01T08:10:00.000Z',
    });
    expect(first?.distanceM).toBeGreaterThan(1000);
    // A range, and the devices asked for.
    const ranged = daysResponseSchema.parse(
      await jsonOf(
        await get(api, `/api/stats/days?from=2026-12-02&to=2026-12-03&deviceIds=${two.device.id}`),
      ),
    );
    expect(ranged.days.map((day) => [day.date, day.deviceId])).toEqual([
      ['2026-12-03', two.device.id],
    ]);
  });

  test("a person reads only their own days, and another person's device is an unknown one", async () => {
    const api = await started();
    const mine = await make(api, ada, { name: 'Mine' });
    const theirs = await make(api, bob, { name: 'Theirs' });
    await importRecords(api, ada, mine.device.id, { positions: [at('2026-12-01T08:00:00.000Z')] });
    await importRecords(api, bob, theirs.device.id, {
      positions: [at('2026-12-01T08:00:00.000Z'), at('2026-12-01T08:05:00.000Z')],
    });
    await queueAndRefresh(api, mine.device.id, theirs.device.id);
    const query = '/api/stats/days?from=2026-12-01&to=2026-12-01';
    const own = daysResponseSchema.parse(await jsonOf(await get(api, query, ada)));
    expect(own.days.map((day) => day.deviceId)).toEqual([mine.device.id]);
    const bobs = daysResponseSchema.parse(await jsonOf(await get(api, query, bob)));
    expect(bobs).toMatchObject({ timezone: 'Asia/Tokyo' });
    expect(bobs.days.map((day) => [day.deviceId, day.points])).toEqual([[theirs.device.id, 2]]);
    for (const ids of [theirs.device.id, `${mine.device.id},${theirs.device.id}`]) {
      const refused = await get(api, `${query}&deviceIds=${ids}`, ada);
      expect(refused.status).toBe(404);
      expect(JSON.stringify(await refused.json())).not.toContain(theirs.device.id);
    }
    expect((await get(api, query, null)).status).toBe(401);
  });

  test('refuses a range that is no range, and a person without devices has no days', async () => {
    const api = await started();
    for (const query of [
      'from=2026-12-02&to=2026-12-01',
      'from=2025-01-01&to=2026-12-01',
      'from=2026-12-01',
      'from=x&to=2026-12-01',
      'from=2026-12-01&to=2026-12-02&deviceIds=nope',
    ]) {
      expect((await get(api, `/api/stats/days?${query}`)).status).toBe(400);
    }
    const none = daysResponseSchema.parse(
      await jsonOf(await get(api, '/api/stats/days?from=2026-12-01&to=2026-12-02')),
    );
    expect(none).toEqual({ timezone: 'Europe/Brussels', days: [] });
    // 400 days exactly are allowed.
    expect((await get(api, '/api/stats/days?from=2025-11-01&to=2026-12-06')).status).toBe(200);
  });

  test("a change of the person's time zone puts every day where the new zone has it", async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    // 23:30 UTC is already the next day in Brussels and still the same day in New York.
    await importRecords(api, ada, device.id, { positions: [at('2026-12-01T23:30:00.000Z')] });
    await queueAndRefresh(api, device.id);
    const days = async () =>
      daysResponseSchema.parse(
        await jsonOf(await get(api, '/api/stats/days?from=2026-11-30&to=2026-12-03')),
      );
    expect((await days()).days.map((day) => day.date)).toEqual(['2026-12-02']);
    const changed = await api.send('PATCH', '/api/me', {
      as: ada,
      body: { timezone: 'America/New_York' },
    });
    expect(changed.status).toBe(200);
    await refresh(api, device.id);
    expect(await days()).toMatchObject({ timezone: 'America/New_York' });
    expect((await days()).days.map((day) => day.date)).toEqual(['2026-12-01']);
  });

  test('a deleted device takes its statistics and marks with it', async () => {
    const api = await started();
    const gone = await make(api, ada, { name: 'Gone' });
    const kept = await make(api, ada, { name: 'Kept' });
    for (const device of [gone.device, kept.device]) {
      await importRecords(api, ada, device.id, { positions: [at('2026-12-01T08:00:00.000Z')] });
    }
    await queueAndRefresh(api, gone.device.id, kept.device.id);
    await api.operator.invoke('tracks.requeueDays', {});
    await api.runtime.drainJobs();
    expect((await api.rows('tracks.dayStat')).length).toBe(2);
    expect((await api.rows('tracks.dayMark')).length).toBe(2);
    expect((await api.send('DELETE', `/api/devices/${gone.device.id}`, { as: ada })).status).toBe(
      204,
    );
    await api.runtime.drainJobs();
    for (const entity of ['tracks.dayStat', 'tracks.dayMark'] as const) {
      expect((await api.rows(entity)).map((row) => row.deviceId)).toEqual([kept.device.id]);
    }
    const stats = await api.rows('tracks.dayStat', true);
    expect(stats.filter((row) => row.deviceId === gone.device.id).map((row) => row.points)).toEqual(
      [0],
    );
  });
});

describe('POST /api/locations/delete', () => {
  test('answers 503 `unavailable` for now, signed in or not, and deletes nothing', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    await importRecords(api, ada, device.id, { positions: [at('2026-12-01T08:00:00.000Z')] });
    for (const as of [ada, undefined]) {
      const answer = await api.send('POST', '/api/locations/delete', {
        ...(as === undefined ? {} : { as }),
        body: {
          deviceId: device.id,
          from: '2026-12-01T00:00:00.000Z',
          to: '2026-12-02T00:00:00.000Z',
        },
      });
      expect(answer.status).toBe(503);
      expect(await jsonOf(answer)).toMatchObject({ error: { code: 'unavailable' } });
    }
    expect((await api.rows('tracks.trackHour')).length).toBe(1);
  });
});
