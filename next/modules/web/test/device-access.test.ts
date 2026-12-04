import { sha256 } from '@keelwerk/core/crypto';
import { deviceListResponseSchema, deviceResponseSchema } from '@trail/contracts/device';
import { afterEach, describe, expect, test } from 'vitest';
import { errorOf, make, unknownDevice } from './support/device-kit.ts';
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

describe('only the person sees and changes their own devices', () => {
  test("another person's device, an unknown id and a malformed one are all 404, for every route", async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const routes: [method: string, suffix: string][] = [
      ['GET', ''],
      ['PATCH', ''],
      ['DELETE', ''],
      ['POST', '/token'],
      ['GET', '/ingest-log'],
    ];
    for (const id of [device.id, unknownDevice, 'not-a-uuid']) {
      for (const [method, suffix] of routes) {
        const answer = await api.send(method, `/api/devices/${id}${suffix}`, {
          as: bob,
          ...(method === 'PATCH' ? { body: { name: 'mine' } } : {}),
        });
        expect(`${method} ${suffix} ${id} ${answer.status}`).toBe(`${method} ${suffix} ${id} 404`);
        expect((await errorOf(answer)).code).toBe('not_found');
      }
    }
    const listed = await api.send('GET', '/api/devices', { as: bob });
    expect(deviceListResponseSchema.parse(await listed.json()).devices).toEqual([]);
    // Nothing of it happened to the device.
    const kept = await api.send('GET', `/api/devices/${device.id}`, { as: ada });
    expect(deviceResponseSchema.parse(await kept.json()).device.name).toBe('Phone');
  });

  test('a person the people module does not know sees no device and changes none', async () => {
    const api = await started();
    const { device } = await make(api, ada, { name: 'Phone' });
    const stranger = '01900000-0000-7000-8000-0000000000ff';
    const listed = await api.send('GET', '/api/devices', { as: stranger });
    expect(deviceListResponseSchema.parse(await listed.json()).devices).toEqual([]);
    expect((await api.send('GET', `/api/devices/${device.id}`, { as: stranger })).status).toBe(404);
    expect(
      (await api.send('POST', '/api/devices', { as: stranger, body: { name: 'x' } })).status,
    ).toBe(404);
  });

  test('nobody signed in is a 401, and a credential that is no session may read and change but not make, rotate or delete', async () => {
    const api = await started();
    const { device, credentials } = await make(api, ada, { name: 'Phone' });
    expect((await api.send('GET', '/api/devices')).status).toBe(401);
    expect((await api.send('POST', '/api/devices', { body: { name: 'x' } })).status).toBe(401);
    expect((await api.send('GET', `/api/devices/${device.id}`, { token: ada })).status).toBe(200);
    const renamed = await api.send('PATCH', `/api/devices/${device.id}`, {
      token: ada,
      body: { name: 'Renamed' },
    });
    expect(renamed.status).toBe(200);
    const made = await api.send('POST', '/api/devices', { token: ada, body: { name: 'Second' } });
    expect(made.status).toBe(403);
    const rotated = await api.send('POST', `/api/devices/${device.id}/token`, { token: ada });
    expect(rotated.status).toBe(403);
    expect((await errorOf(rotated)).code).toBe('forbidden');
    const deleted = await api.send('DELETE', `/api/devices/${device.id}`, { token: ada });
    expect(deleted.status).toBe(403);
    const rows = await api.rows('devices.device');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(sha256(credentials.accessToken));
  });
});
