import { deviceAppInfo } from '@trail/contracts/deviceApp';
import { describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { batch, okAnswer, started, withPhone } from './support/overland-case.ts';
import { feature, phone } from './support/phone-kit.ts';
import { ada, type startDevices } from './support/start-devices.ts';

describe('what is refused, with nothing written', () => {
  const stored = async (api: Awaited<ReturnType<typeof startDevices>>) => [
    (await api.rows('tracks.trackHour')).length,
    (await api.rows('tracks.logEntry')).length,
    (await api.rows('tracks.reject')).length,
    (await api.rows('devices.device')).map((row) => [row.pointsTotal, row.lastSeenAt, row.cache]),
  ];

  test("a wrong, a missing, a misshapen and a rotated-away token: 401 in the phone app's error body", async () => {
    const { api, id, token } = await withPhone();
    const before = await stored(api);
    const wrong = `trl_${'A'.repeat(43)}`;
    const refusedInTheApp = async (answer: Response, label: string) => {
      expect(answer.status, label).toBe(401);
      expect(await answer.json(), label).toEqual({ error: 'Invalid access token' });
      expect(answer.headers.get('www-authenticate'), label).toContain('Bearer');
    };
    await refusedInTheApp(await phone(api, wrong, { body: batch }), 'wrong');
    await refusedInTheApp(await phone(api, undefined, { body: batch }), 'missing');
    await refusedInTheApp(
      await phone(api, undefined, { body: batch, query: `?token=${wrong}` }),
      'wrong in the query',
    );
    await refusedInTheApp(
      await phone(api, undefined, { body: batch, query: '?token=short' }),
      'misshapen in the query',
    );
    // A bearer token that is no token of ours is refused by the host before the route.
    expect((await phone(api, 'not-a-token', { body: batch })).status).toBe(401);
    const rotated = await api.send('POST', `/api/devices/${id}/token`, { as: ada });
    expect(rotated.status).toBe(200);
    await refusedInTheApp(await phone(api, token, { body: batch }), 'rotated away');
    await refusedInTheApp(
      await phone(api, undefined, { body: batch, query: `?token=${token}` }),
      'rotated away in the query',
    );
    expect(await stored(api)).toEqual(before);
  });

  test('a device that is not set up for Overland, and one that is gone', async () => {
    const api = await started();
    const other = await make(api, ada, { name: 'Tracker', source: 'owntracks' });
    const before = await stored(api);
    const answer = await phone(api, other.credentials.accessToken, { body: batch });
    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual({
      error: `This device is set up for ${deviceAppInfo.owntracks.name} in Trail. To use another app, set the device up again on its page in Trail.`,
    });
    const gone = await make(api, ada, { name: 'Gone' });
    await api.send('DELETE', `/api/devices/${gone.device.id}`, { as: ada });
    expect((await phone(api, gone.credentials.accessToken, { body: batch })).status).toBe(401);
    expect((await stored(api)).slice(0, 3)).toEqual(before.slice(0, 3));
  });

  test('a body that is no upload is a 400 that says what is expected; nothing is written', async () => {
    const { api, token } = await withPhone();
    const before = await stored(api);
    const message =
      'Expected Overland JSON with a "locations" array. In Overland set Logging Mode to “All Data”.';
    for (const body of [
      {},
      { _type: 'location', lat: 51.05, lon: 3.72, tst: 1 },
      { locations: 5 },
      [],
      '{oops',
      'null',
    ]) {
      const answer = await phone(api, token, { body });
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(await answer.json()).toEqual({ error: message });
    }
    const tooMany = {
      locations: Array.from({ length: 5001 }, () => feature('2026-12-04T10:00:00Z')),
    };
    expect((await phone(api, token, { body: tooMany })).status).toBe(400);
    expect(await stored(api)).toEqual(before);
  });

  test('a compressed body is 415, a body over 5 MiB is 413, any other method is 405', async () => {
    const { api, token } = await withPhone();
    const before = await stored(api);
    const compressed = await phone(api, token, {
      body: new Uint8Array([0x1f, 0x8b, 8, 0]),
      headers: { 'content-encoding': 'gzip' },
    });
    expect(compressed.status).toBe(415);
    expect(await compressed.json()).toEqual({ error: 'Unsupported request body encoding.' });
    const big = await phone(api, token, {
      body: JSON.stringify({ locations: [], padding: 'x'.repeat(5 * 1024 * 1024) }),
    });
    expect(big.status).toBe(413);
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const refused = await phone(api, token, { method, body: '{}' });
      expect(refused.status, method).toBe(405);
      expect(refused.headers.get('allow')).toBe('GET, POST');
    }
    expect(await stored(api)).toEqual(before);
  });
});

describe('the answer is given only after the write', () => {
  test('an upload that the store cannot write is never answered as success', async () => {
    const { api, token } = await withPhone();
    expect(await (await phone(api, token, { body: batch })).text()).toBe(okAnswer);
    // The token is found (the lookup works), then the unit that writes the rows cannot commit.
    const { adapter } = api.runtime;
    const unit = adapter.unit.bind(adapter);
    let failed = 0;
    adapter.unit = ((namespace, scope, fn, options) =>
      options?.readOnly === true
        ? unit(namespace, scope, fn, options)
        : unit(
            namespace,
            scope,
            async (open) => {
              await fn(open);
              failed += 1;
              throw new Error('the commit failed');
            },
            options,
          )) as typeof adapter.unit;
    const before = (await api.rows('tracks.trackHour')).length;
    const answer = await phone(api, token, {
      body: { locations: [feature('2026-12-04T11:40:00Z')] },
    });
    expect(failed).toBeGreaterThan(0);
    expect(await api.rows('tracks.trackHour')).toHaveLength(before);
    expect(answer.status).toBeGreaterThanOrEqual(500);
    expect(await answer.text()).not.toContain('"result":"ok"');
  });
});
