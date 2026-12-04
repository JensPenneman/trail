import { deviceListResponseSchema, deviceResponseSchema } from '@trail/contracts/device';
import { overlandSetupUrl } from '@trail/contracts/overlandSetupUrl';
import { afterEach, describe, expect, test } from 'vitest';
import { errorOf, make, unknownDevice } from './support/device-kit.ts';
import { ada, bob, origin, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async () => {
  current = await startDevices();
  return current;
};

describe('make, list, read and change', () => {
  test('a device is made with its credentials shown once, and a list and a read show the summary without the token', async () => {
    const api = await started();
    const { device, credentials } = await make(api, ada, { name: 'Jens’s iPhone' });
    if (credentials.app !== 'overland') throw new Error(`credentials for ${credentials.app}`);
    expect(credentials.accessToken).toMatch(/^trl_[A-Za-z0-9_-]{43}$/);
    expect(credentials.deviceKey).toMatch(/^jenss-iphone-[a-z0-9]{4}$/);
    expect(credentials.endpoint).toBe(`${origin}/api/overland`);
    expect(credentials.setupUrl).toBe(
      overlandSetupUrl({
        endpoint: credentials.endpoint,
        accessToken: credentials.accessToken,
        deviceKey: credentials.deviceKey,
      }),
    );
    expect(device).toMatchObject({
      name: 'Jens’s iPhone',
      source: 'overland',
      tokenHint: credentials.accessToken.slice(-4),
      alertsEnabled: true,
      lastSeenAt: null,
      lastLocation: null,
      battery: null,
      liveTrip: null,
      counts: { today: 0, last24h: 0, total: 0 },
      pendingSettings: null,
    });
    const listed = await api.send('GET', '/api/devices', { as: ada });
    const text = await listed.text();
    expect(deviceListResponseSchema.parse(JSON.parse(text)).devices.map((item) => item.id)).toEqual(
      [device.id],
    );
    const got = await api.send('GET', `/api/devices/${device.id}`, { as: ada });
    expect(deviceResponseSchema.parse(await got.clone().json()).device).toEqual(device);
    expect(text + (await got.text())).not.toContain(credentials.accessToken);
  });

  test('every app gets what it needs, and an unknown app is a 400 with the field named', async () => {
    const api = await started();
    const pixel = await make(api, ada, { name: 'Jens’s Pixel', source: 'owntracks' });
    expect(pixel.credentials).toMatchObject({
      app: 'owntracks',
      endpoint: `${origin}/api/owntracks`,
      username: pixel.device.deviceKey,
      deviceId: pixel.device.deviceKey,
      trackerId: 'JP',
    });
    for (const source of ['traccar', 'osmand', 'gpslogger'] as const) {
      const made = await make(api, ada, { name: `Phone ${source}`, source });
      expect(made.device.source).toBe(source);
      expect(made.credentials).toMatchObject({ app: source, endpoint: `${origin}/api/osmand` });
    }
    const unknown = await api.send('POST', '/api/devices', {
      as: ada,
      body: { name: 'Garmin', source: 'garmin' },
    });
    expect(unknown.status).toBe(400);
    expect((await errorOf(unknown)).fields).toHaveProperty('source');
  });

  test('a chosen Device ID is free once per person, and what is invalid says which field', async () => {
    const api = await started();
    await make(api, ada, { name: 'Watch', deviceKey: 'watch' });
    const again = await api.send('POST', '/api/devices', {
      as: ada,
      body: { name: 'Other watch', deviceKey: 'watch' },
    });
    expect(again.status).toBe(409);
    expect((await errorOf(again)).fields).toHaveProperty('deviceKey');
    // Another person may use the same Device ID.
    await make(api, bob, { name: 'Watch', deviceKey: 'watch' });
    const invalid = await api.send('POST', '/api/devices', {
      as: ada,
      body: { name: ' ', deviceKey: 'Not A Slug' },
    });
    expect(invalid.status).toBe(400);
    expect(Object.keys((await errorOf(invalid)).fields ?? {}).sort()).toEqual([
      'deviceKey',
      'name',
    ]);
  });

  test('a device is renamed, its alerts switched and a preset queued and cancelled; a preset for another app is a conflict', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'iPhone' });
    const patch = (id: string, body: unknown) =>
      api.send('PATCH', `/api/devices/${id}`, { as: ada, body });
    const changed = await patch(device.id, {
      name: 'iPhone 15',
      alertsEnabled: false,
      pendingSettings: 'battery-saver',
    });
    expect(changed.status).toBe(200);
    expect(deviceResponseSchema.parse(await changed.json()).device).toMatchObject({
      name: 'iPhone 15',
      alertsEnabled: false,
      pendingSettings: 'battery-saver',
    });
    const cancelled = await patch(device.id, { pendingSettings: null });
    expect(deviceResponseSchema.parse(await cancelled.json()).device.pendingSettings).toBeNull();
    expect((await patch(device.id, {})).status).toBe(400);
    expect((await patch(device.id, { pendingSettings: 'turbo' })).status).toBe(400);
    const traccar = await make(api, ada, { name: 'Preset-less', source: 'traccar' });
    const refused = await patch(traccar.device.id, { pendingSettings: 'balanced' });
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe('conflict');
    // Withdrawing one, which no device of another app can have, is no conflict.
    expect(
      (await patch(traccar.device.id, { pendingSettings: null, name: 'Renamed' })).status,
    ).toBe(200);
  });
});

describe('what this version does not answer yet', () => {
  test("the device paths that are not the dashboard's answer 503 unavailable", async () => {
    const api = await started();
    const answer = await api.send('POST', `/api/v1/devices/${unknownDevice}/mode`, {
      as: ada,
      body: {},
    });
    expect(answer.status).toBe(503);
    expect((await errorOf(answer)).code).toBe('unavailable');
  });
});
