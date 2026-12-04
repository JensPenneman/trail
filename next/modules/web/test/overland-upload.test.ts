import { sha256 } from '@keelwerk/core/crypto';
import { findPlaintext } from '@keelwerk/testing';
import { ingestLogResponseSchema } from '@trail/contracts/ingestLog';
import { describe, expect, test } from 'vitest';
import { batch, deviceOf, okAnswer, withPhone } from './support/overland-case.ts';
import { feature, phone, phoneAgent, trackEvents, wire } from './support/phone-kit.ts';
import { ada } from './support/start-devices.ts';

describe('an upload with a valid token', () => {
  test('is stored and answered with the exact text; the log, the device and the event show it', async () => {
    const { api, id, token } = await withPhone();
    const answer = await phone(api, token, { body: batch });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe(okAnswer);
    expect(answer.headers.get('content-type')).toContain('application/json');

    const hours = await api.rows('tracks.trackHour');
    // The trip is in the hour it started, which has no position.
    expect(hours.map((row) => [row.hour, row.positions]).sort()).toEqual([
      ['2026-12-04T10', 0],
      ['2026-12-04T11', 2],
    ]);
    expect(await api.rows('tracks.reject')).toHaveLength(1);
    const log = ingestLogResponseSchema.parse(
      await (await api.send('GET', `/api/devices/${id}/ingest-log`, { as: ada })).json(),
    );
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]).toMatchObject({
      records: 6,
      locations: 2,
      duplicates: 0,
      visits: 1,
      trips: 1,
      events: 1,
      rejected: 1,
      source: 'overland',
      userAgent: phoneAgent,
    });
    expect(log.entries[0]?.durationMs).toBeGreaterThanOrEqual(0);

    const device = await deviceOf(api, id);
    expect(device.counts).toEqual({ today: 2, last24h: 2, total: 2 });
    expect(device.lastSeenAt).toBe('2026-12-04T12:00:00Z');
    // The phone's `current` is newer than the points; the battery is the newest reading of any record.
    expect(device.lastLocation).toEqual({
      lat: 20.7,
      lon: 10.7,
      recordedAt: '2026-12-04T11:30:00.000Z',
      accuracy: 6,
      speed: 4.9,
      altitude: 12,
      course: 251,
      motion: ['cycling'],
    });
    expect(device.battery).toEqual({
      level: 0.77,
      state: 'unplugged',
      recordedAt: '2026-12-04T11:30:00.000Z',
    });
    expect(device.liveTrip).toEqual({
      mode: 'bicycle',
      startedAt: '2026-12-04T10:30:12.000Z',
      distanceM: 14_120.6,
    });
    // One event says what span of time the new records are in.
    const uploaded = (await trackEvents(api)).filter((event) => event.name === 'uploaded');
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0]?.data).not.toContain('2026-12-04');
  });

  test('moves the cache forward only: an older upload changes neither the position nor the battery, and the trip in progress is the last one told', async () => {
    const { api, id, token } = await withPhone();
    await phone(api, token, { body: batch });
    const older = {
      locations: [feature('2026-12-04T09:00:00Z', { batteryLevel: 0.3 }, [1, 2])],
    };
    expect((await phone(api, token, { body: older })).status).toBe(200);
    const device = await deviceOf(api, id);
    expect(device.lastLocation?.recordedAt).toBe('2026-12-04T11:30:00.000Z');
    expect(device.battery?.level).toBe(0.77);
    expect(device.liveTrip).toBeNull();
    expect(device.counts.total).toBe(3);
  });

  test('the same batch twice stores its positions once and says nothing new the second time', async () => {
    const { api, id, token } = await withPhone();
    await phone(api, token, { body: batch });
    const hours = await api.rows('tracks.trackHour');
    const again = await phone(api, token, { body: batch });
    expect(await again.text()).toBe(okAnswer);
    expect(await api.rows('tracks.trackHour')).toEqual(hours);
    const device = await deviceOf(api, id);
    expect(device.counts.total).toBe(2);
    expect(
      ingestLogResponseSchema
        .parse(await (await api.send('GET', `/api/devices/${id}/ingest-log`, { as: ada })).json())
        .entries.map((entry) => [entry.locations, entry.duplicates]),
    ).toEqual(
      expect.arrayContaining([
        [0, 2],
        [2, 0],
      ]),
    );
    expect((await trackEvents(api)).filter((event) => event.name === 'uploaded')).toHaveLength(1);
  });

  test('takes the token from ?token= or ?access_token= as well, and the probe answers the name', async () => {
    const { api, token } = await withPhone('My iPhone');
    for (const name of ['token', 'access_token']) {
      const answer = await phone(api, undefined, {
        query: `?${name}=${token}`,
        body: { locations: [] },
      });
      expect(await answer.text()).toBe(okAnswer);
    }
    const probe = await phone(api, undefined, { method: 'GET', query: `?token=${token}` });
    expect(probe.status).toBe(200);
    expect(await probe.json()).toEqual({ name: 'My iPhone' });
  });

  test('sends a queued preset exactly once, with the settings of the preset', async () => {
    const { api, id, token } = await withPhone();
    await api.send('PATCH', `/api/devices/${id}`, {
      as: ada,
      body: { pendingSettings: 'balanced' },
    });
    const first = await (await phone(api, token, { body: { locations: [] } })).json();
    expect(first).toEqual({
      result: 'ok',
      set: {
        ...wire({ sendInterval: '5m' }),
        main: expect.objectContaining(wire({ trackingMode: 'standard', batchSize: 200 })),
      },
    });
    expect(await (await phone(api, token, { body: { locations: [] } })).text()).toBe(okAnswer);
    const device = await deviceOf(api, id);
    expect(device.pendingSettings).toBeNull();
    expect(device.settingsAppliedAt).toBe('2026-12-04T12:00:00Z');
  });

  test('a malformed record is a 200 with a reject row; a record at 0,0 is rejected', async () => {
    const { api, token } = await withPhone();
    const answer = await phone(api, token, {
      body: {
        locations: [
          feature('2026-12-04T10:00:00Z'),
          feature('2026-12-04T10:00:01Z', {}, [0, 0]),
          'not a feature',
        ],
      },
    });
    expect(await answer.text()).toBe(okAnswer);
    const reasons = (await api.rows('tracks.reject')).map((row) => row.reason).sort();
    expect(reasons).toContain('coordinates are exactly 0,0');
    expect(reasons).toContain('record is not an object');
    expect(reasons).toHaveLength(2);
  });

  test('a token and a secret key a phone puts into its upload are kept nowhere', async () => {
    const { api, token } = await withPhone();
    const secret = token.slice('trl_'.length);
    await phone(api, token, {
      body: {
        locations: [
          feature('2026-12-04T10:00:00Z', {
            wifi: token,
            note: `token=${token}`,
            token,
            password: 'p',
            motion: [token],
          }),
          feature('2026-12-04T10:00:01Z', { note: token }, [0, 0]),
        ],
      },
    });
    const dump = await api.dump();
    expect(findPlaintext(dump, [token, secret])).toEqual([]);
    expect(findPlaintext(JSON.stringify(api.lines), [token, secret])).toEqual([]);
    const [hour] = await api.rows('tracks.trackHour');
    expect(String(hour?.content)).toContain('[redacted]');
    expect(String(hour?.content)).not.toContain('"password"');
    expect(JSON.stringify(await api.rows('tracks.reject'))).not.toContain(secret);
  });

  test('texts of the phone that are very long are cut in the device cache, and the upload still lands', async () => {
    const { api, id, token } = await withPhone();
    const answer = await phone(api, token, {
      body: {
        locations: [
          feature('2026-12-04T10:00:00Z', {
            motion: Array.from({ length: 3000 }, () => 'm'.repeat(100)),
          }),
        ],
        trip: { start: '2026-12-04T09:00:00Z', mode: 'x'.repeat(100_000), distance: 5 },
      },
    });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe(okAnswer);
    const device = await deviceOf(api, id);
    expect(device.lastLocation?.motion).toEqual(Array.from({ length: 16 }, () => 'm'.repeat(64)));
    expect(device.liveTrip).toMatchObject({ mode: 'x'.repeat(64) });
    expect(device.counts).toMatchObject({ total: 1 });
  });

  test('no coordinate, token or hash is in a receipt, event, log line or answer', async () => {
    const { api, token } = await withPhone();
    const canary = [11.1234567, 22.7654321];
    const answer = await phone(api, token, {
      body: { locations: [feature('2026-12-04T10:00:00Z', { wifi: 'CanaryNet' }, canary)] },
    });
    const everything = await api.dump();
    const events = JSON.stringify(await trackEvents(api));
    const seen = [`${canary[1]}`, `${canary[0]}`, 'CanaryNet', token, sha256(token)];
    // The device's row holds the hash of its token, as production does; nothing else holds it.
    expect(findPlaintext(everything, seen.slice(0, 4))).toEqual([]);
    // ... exactly once: a receipt or an event that held it would show as a second place.
    expect(everything.split(sha256(token)).length - 1).toBe(1);
    expect(findPlaintext(JSON.stringify(api.lines) + events + (await answer.text()), seen)).toEqual(
      [],
    );
  });

  test('two uploads at once both land: no point is lost and none is counted twice', async () => {
    const { api, id, token } = await withPhone();
    const upload = (offset: number) =>
      phone(api, token, {
        body: {
          locations: Array.from({ length: 5 }, (_, at) =>
            feature(`2026-12-04T10:${String(offset + at).padStart(2, '0')}:00Z`),
          ),
        },
      });
    const answers = await Promise.all([upload(0), upload(10), upload(20)]);
    expect(await Promise.all(answers.map((one) => one.text()))).toEqual([
      okAnswer,
      okAnswer,
      okAnswer,
    ]);
    expect((await deviceOf(api, id)).counts.total).toBe(15);
    const [hour] = await api.rows('tracks.trackHour');
    expect(hour?.positions).toBe(15);
  });
});
