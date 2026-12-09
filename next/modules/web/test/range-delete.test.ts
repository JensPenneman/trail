import { apiErrorSchema } from '@trail/contracts/errors';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { batch, deviceOf, withPhone } from './support/overland-case.ts';
import { feature, phone } from './support/phone-kit.ts';
import { ada, bob, origin, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});

/** The hour rows of one device as the sealed reader gives them (live rows only). */
const hoursOf = async (api: Awaited<ReturnType<typeof startDevices>>, device: string) =>
  (await api.rows('tracks.trackHour')).filter((row) => row.deviceId === device);

/** The records an hour row holds, in all its lists. */
const recordsIn = (rows: Awaited<ReturnType<typeof hoursOf>>) =>
  rows.reduce((total, row) => {
    const content = JSON.parse(String(row.content)) as Record<string, unknown[]>;
    return (
      total +
      ['positions', 'visits', 'trips', 'events'].reduce(
        (sum, list) => sum + (content[list]?.length ?? 0),
        0,
      )
    );
  }, 0);

const deleteBody = (deviceId: string, from: string, to: string) => ({ deviceId, from, to });
const errorOf = async (answer: Response) => apiErrorSchema.parse(await answer.json()).error;

describe('the range delete of a browser session', () => {
  test("a range of one local day removes that day's records, keeps the rest, and the total and cache follow", async () => {
    const { api, id, token } = await withPhone();
    expect((await phone(api, token, { body: batch })).status).toBe(200);
    expect((await deviceOf(api, id)).lastLocation).not.toBeNull();
    const before = recordsIn(await hoursOf(api, id));
    expect(before).toBeGreaterThan(0);

    // The day of 4 December in Brussels is the UTC span from 3 December 23:00 to 4 December 23:00.
    const answer = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-03T23:00:00.000Z', '2026-12-04T23:00:00.000Z'),
    });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ deleted: before });
    expect(await hoursOf(api, id)).toEqual([]);
    const device = await deviceOf(api, id);
    expect(device.lastLocation).toBeNull();
    expect(device.battery).toBeNull();
    expect(device.counts.total).toBe(0);
  });

  test('a range over several days with data is deleted day by day in one request, and a repeat finds nothing', async () => {
    const { api, id, token } = await withPhone();
    const upload = await phone(api, token, {
      body: {
        locations: [
          feature('2026-12-02T10:00:00Z'),
          feature('2026-12-03T10:00:00Z'),
          feature('2026-12-03T10:05:00Z'),
        ],
      },
    });
    expect(upload.status).toBe(200);
    const body = deleteBody(id, '2026-12-01T23:00:00.000Z', '2026-12-04T11:00:00.000Z');
    const first = await api.send('POST', '/api/locations/delete', { as: ada, body });
    expect(await first.json()).toEqual({ deleted: 3 });
    expect(await hoursOf(api, id)).toEqual([]);
    const again = await api.send('POST', '/api/locations/delete', { as: ada, body });
    expect(await again.json()).toEqual({ deleted: 0 });
  });

  test('a point uploaded in the hour a delete covered is stored again and read back', async () => {
    const { api, id, token } = await withPhone();
    await phone(api, token, { body: batch });
    // Now is 12:00 UTC on 4 December; the batch's points are in the hour before.
    const deleted = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-04T11:00:00.000Z', '2026-12-04T13:00:00.000Z'),
    });
    expect(deleted.status).toBe(200);
    expect((await hoursOf(api, id)).filter((row) => row.hour === '2026-12-04T12')).toEqual([]);
    const upload = await phone(api, token, {
      body: { locations: [feature('2026-12-04T12:00:30Z')] },
    });
    expect(upload.status).toBe(200);
    // The trip that started at 10:30 lies outside the range and keeps its hour.
    expect((await hoursOf(api, id)).map((row) => row.hour).sort()).toEqual([
      '2026-12-04T10',
      '2026-12-04T12',
    ]);
    const read = await api.send('GET', `/api/locations?deviceId=${id}&limit=10`, { as: ada });
    expect(JSON.stringify(await read.json())).toContain('2026-12-04T12:00:30');
  });

  test('a request without a browser session, from a bearer token or from another origin changes nothing', async () => {
    const { api, id, token } = await withPhone();
    await phone(api, token, { body: batch });
    const before = JSON.stringify(await hoursOf(api, id));
    const body = deleteBody(id, '2026-12-03T23:00:00.000Z', '2026-12-04T23:00:00.000Z');
    expect((await api.send('POST', '/api/locations/delete', { token: ada, body })).status).toBe(
      401,
    );
    expect((await api.send('POST', '/api/locations/delete', { body })).status).toBe(401);
    const foreign = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body,
      headers: { origin: 'https://evil.test' },
    });
    expect(foreign.status).toBe(403);
    const cross = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body,
      headers: { origin, 'sec-fetch-site': 'cross-site' },
    });
    expect(cross.status).toBe(403);
    expect(JSON.stringify(await hoursOf(api, id))).toBe(before);
  });

  test("another person's device and an unknown device answer the same 404; a body the contract refuses is 400", async () => {
    const api = await startDevices();
    current = api;
    const { device } = await make(api, bob, { name: 'Bob phone' });
    const body = (deviceId: string) =>
      deleteBody(deviceId, '2026-12-03T23:00:00.000Z', '2026-12-04T23:00:00.000Z');
    const theirs = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: body(device.id),
    });
    const unknown = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: body('0199a0f3-5fec-72ad-a30c-5ab9d8908cd3'),
    });
    expect(theirs.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await errorOf(theirs)).toEqual(await errorOf(unknown));
    const reversed = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(device.id, '2026-12-04T23:00:00.000Z', '2026-12-03T23:00:00.000Z'),
    });
    expect(reversed.status).toBe(400);
  });
});
