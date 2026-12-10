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
    // signed in as Ada as well: only the token check can refuse this request
    const bearer = { authorization: `Bearer ${token}` };
    expect(
      (await api.send('POST', '/api/locations/delete', { as: ada, headers: bearer, body })).status,
    ).toBe(401);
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

/** The times of the positions the hour rows of one device hold, in the order the rows hold them. */
const positionsOf = async (api: Awaited<ReturnType<typeof startDevices>>, device: string) =>
  (await hoursOf(api, device)).flatMap((row) =>
    (JSON.parse(String(row.content)) as { positions: { recordedAt: string }[] }).positions.map(
      (position) => Date.parse(position.recordedAt),
    ),
  );

/** The refresh of a device's day statistics, as an operator asks for it. */
const refresh = (api: Awaited<ReturnType<typeof startDevices>>, device: string) =>
  api.operator.invoke('tracks.refreshDays', { deviceId: device } as never);

describe('the range delete finds its days and bounds by the hour rows', () => {
  test('a day with visits only is found and deleted once the refresh has taken its mark', async () => {
    const { api, id, token } = await withPhone();
    const visit = feature('2026-12-04T11:01:00Z', {
      action: 'visit',
      arrivalDate: '2026-12-04T10:00:00Z',
    });
    expect((await phone(api, token, { body: { locations: [visit] } })).status).toBe(200);
    await refresh(api, id);
    expect(await hoursOf(api, id)).not.toEqual([]);
    const answer = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-03T23:00:00.000Z', '2026-12-04T23:00:00.000Z'),
    });
    expect(await answer.json()).toEqual({ deleted: 1 });
    expect(await hoursOf(api, id)).toEqual([]);
  });

  test('a later delete finds the day that keeps only a visit, after an earlier delete took its positions', async () => {
    const { api, id, token } = await withPhone();
    const uploaded = await phone(api, token, {
      body: {
        locations: [
          feature('2026-12-04T08:00:00Z'),
          feature('2026-12-04T08:30:00Z'),
          feature('2026-12-04T09:00:00Z'),
          feature('2026-12-04T15:00:00Z', {
            action: 'visit',
            arrivalDate: '2026-12-04T15:00:00Z',
          }),
        ],
      },
    });
    expect(uploaded.status).toBe(200);
    await refresh(api, id);
    const morning = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-04T08:00:00.000Z', '2026-12-04T12:00:00.000Z'),
    });
    expect(await morning.json()).toEqual({ deleted: 3 });
    await refresh(api, id);
    const afternoon = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-04T12:00:00.000Z', '2026-12-04T18:00:00.000Z'),
    });
    expect(await afternoon.json()).toEqual({ deleted: 1 });
    expect(await hoursOf(api, id)).toEqual([]);
  });

  test('a range is half-open: its start goes, the instant before it and its end stay, and a trip that starts before it stays', async () => {
    const { api, id, token } = await withPhone();
    const uploaded = await phone(api, token, {
      body: {
        locations: [
          feature('2026-12-04T12:09:59.999Z', { speed: 1 }),
          feature('2026-12-04T12:10:00.000Z', { speed: 2 }),
          feature('2026-12-04T12:49:59.999Z', { speed: 3 }),
          feature('2026-12-04T12:50:00.000Z', { speed: 4 }),
          feature('2026-12-04T12:06:00Z', { type: 'trip', start: '2026-12-04T12:05:00.000Z' }),
        ],
      },
    });
    expect(uploaded.status).toBe(200);
    const answer = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-04T12:10:00.000Z', '2026-12-04T12:50:00.000Z'),
    });
    expect(await answer.json()).toEqual({ deleted: 2 });
    expect(await positionsOf(api, id)).toEqual([
      Date.parse('2026-12-04T12:09:59.999Z'),
      Date.parse('2026-12-04T12:50:00.000Z'),
    ]);
    const trips = (await hoursOf(api, id)).flatMap(
      (row) => (JSON.parse(String(row.content)) as { trips: unknown[] }).trips,
    );
    expect(trips).toHaveLength(1);
  });

  test('the 25-hour day of Europe/Brussels on 25 October 2026 is deleted whole, all its 25 hours', async () => {
    const { api, id, token } = await withPhone();
    const first = Temporal.Instant.from('2026-10-24T22:30:00Z');
    const locations = Array.from({ length: 25 }, (_, hour) =>
      feature(first.add({ hours: hour }).toString(), { speed: 1 }),
    );
    expect((await phone(api, token, { body: { locations } })).status).toBe(200);
    expect(await hoursOf(api, id)).toHaveLength(25);
    const answer = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z'),
    });
    expect(await answer.json()).toEqual({ deleted: 25 });
    expect(await hoursOf(api, id)).toEqual([]);
  });

  test('the operator command line is refused and changes no row', async () => {
    const { api, id, token } = await withPhone();
    expect((await phone(api, token, { body: batch })).status).toBe(200);
    const before = JSON.stringify(await hoursOf(api, id));
    // the framework refuses an operator for a user command: nothing is read or written
    await expect(
      api.operator.invoke('tracks.deleteRange', {
        deviceId: id,
        from: Temporal.Instant.from('2026-12-03T23:00:00Z'),
        to: Temporal.Instant.from('2026-12-04T23:00:00Z'),
      } as never),
    ).rejects.toMatchObject({ code: 'core.forbidden' });
    expect(JSON.stringify(await hoursOf(api, id))).toBe(before);
  });
});

describe('the cap of one request, on real rows', () => {
  test('402 days with data: the first request stops at 400 days with a conflict, the second deletes the rest, the third finds nothing', async () => {
    const { api, id, token } = await withPhone();
    const first = Temporal.Instant.from('2025-10-01T10:00:00Z');
    const locations = Array.from({ length: 402 }, (_, day) =>
      feature(first.add({ hours: 24 * day }).toString(), { speed: 1 }),
    );
    expect((await phone(api, token, { body: { locations } })).status).toBe(200);
    const body = deleteBody(
      id,
      '2025-09-30T22:00:00.000Z',
      Temporal.Instant.from('2025-09-30T22:00:00Z')
        .add({ hours: 24 * 403 })
        .toString(),
    );
    const capped = await api.send('POST', '/api/locations/delete', { as: ada, body });
    expect(capped.status).toBe(409);
    const capError = apiErrorSchema.parse(await capped.json()).error;
    expect(capError.code).toBe('conflict');
    expect(capError.message).toContain('Deleted 400 records');
    // the 401st day starts at its local midnight, where the 400th call stopped
    const next = Temporal.PlainDate.from('2025-10-01')
      .add({ days: 400 })
      .toZonedDateTime('Europe/Brussels')
      .toInstant()
      .toString();
    expect(capError.fields).toEqual({ from: [next] });
    const rest = await api.send('POST', '/api/locations/delete', { as: ada, body });
    expect(rest.status).toBe(200);
    expect(await rest.json()).toEqual({ deleted: 2 });
    const before = JSON.stringify(await hoursOf(api, id));
    const none = await api.send('POST', '/api/locations/delete', { as: ada, body });
    expect(await none.json()).toEqual({ deleted: 0 });
    expect(JSON.stringify(await hoursOf(api, id))).toBe(before);
    expect(await hoursOf(api, id)).toEqual([]);
  }, 300_000);
});

describe('the trip in progress and the range', () => {
  test("a trip in progress that starts inside the deleted range leaves the device's live trip null", async () => {
    const { api, id, token } = await withPhone();
    await phone(api, token, { body: batch });
    expect((await deviceOf(api, id)).liveTrip).not.toBeNull();
    // the trip of the batch starts at 10:30:12 UTC; the range holds that start and no other record of the day but the stays
    const answer = await api.send('POST', '/api/locations/delete', {
      as: ada,
      body: deleteBody(id, '2026-12-04T10:00:00.000Z', '2026-12-04T11:00:00.000Z'),
    });
    expect(answer.status).toBe(200);
    expect((await deviceOf(api, id)).liveTrip).toBeNull();
  });
});
