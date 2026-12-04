import { sha256 } from '@keelwerk/core/crypto';
import { findPlaintext } from '@keelwerk/testing';
import { deviceWithCredentialsResponseSchema } from '@trail/contracts/device';
import { afterEach, describe, expect, test } from 'vitest';
import { errorOf, make } from './support/device-kit.ts';
import { ada, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async () => {
  current = await startDevices();
  return current;
};

describe('the token', () => {
  test('only its hash is stored: it is in no row, receipt, event or log line, and the hash is what the row holds', async () => {
    const api = await started();
    const { device, credentials } = await make(api, ada, { name: 'Phone' });
    const [row] = await api.rows('devices.device');
    expect(row?.tokenHash).toBe(sha256(credentials.accessToken));
    expect(row?.tokenHint).toBe(credentials.accessToken.slice(-4));
    const secret = credentials.accessToken.slice('trl_'.length);
    expect(findPlaintext(await api.dump(), [credentials.accessToken, secret])).toEqual([]);
    expect(findPlaintext(JSON.stringify(api.lines), [credentials.accessToken, secret])).toEqual([]);
    expect(device.tokenHint).toBe(credentials.accessToken.slice(-4));
  });

  test('a rotation shows the new token once, stores its hash only and the old token stops working at once', async () => {
    const api = await started();
    const phone = await make(api, ada, { name: 'iPhone' });
    const [before] = await api.rows('devices.device');
    expect(before?.tokenHash).toBe(sha256(phone.credentials.accessToken));
    const answer = await api.send('POST', `/api/devices/${phone.device.id}/token`, { as: ada });
    expect(answer.status).toBe(200);
    const { device, credentials } = deviceWithCredentialsResponseSchema.parse(await answer.json());
    expect(credentials.accessToken).not.toBe(phone.credentials.accessToken);
    expect(device.tokenHint).toBe(credentials.accessToken.slice(-4));
    const [after] = await api.rows('devices.device');
    // The only hash the store knows is the new one: the old token no longer finds a device.
    expect(after?.tokenHash).toBe(sha256(credentials.accessToken));
    expect(after?.tokenHash).not.toBe(sha256(phone.credentials.accessToken));
    const dump = await api.dump();
    expect(findPlaintext(dump, [sha256(phone.credentials.accessToken)])).toEqual([]);
    for (const token of [phone.credentials.accessToken, credentials.accessToken]) {
      expect(findPlaintext(dump, [token, token.slice('trl_'.length)])).toEqual([]);
    }
    // No later read shows the new token.
    const read = await (await api.send('GET', `/api/devices/${device.id}`, { as: ada })).text();
    const list = await (await api.send('GET', '/api/devices', { as: ada })).text();
    expect(read + list).not.toContain(credentials.accessToken);
  });

  test('a rotation can move the device to another app with its history, and drops a queued preset', async () => {
    const api = await started();
    const phone = await make(api, ada, { name: 'Moving phone' });
    await api.send('PATCH', `/api/devices/${phone.device.id}`, {
      as: ada,
      body: { pendingSettings: 'balanced' },
    });
    const moved = await api.send('POST', `/api/devices/${phone.device.id}/token`, {
      as: ada,
      body: { source: 'owntracks' },
    });
    expect(moved.status).toBe(200);
    const { device, credentials } = deviceWithCredentialsResponseSchema.parse(await moved.json());
    expect(device).toMatchObject({
      id: phone.device.id,
      source: 'owntracks',
      pendingSettings: null,
    });
    expect(credentials.app).toBe('owntracks');
    const invalid = await api.send('POST', `/api/devices/${phone.device.id}/token`, {
      as: ada,
      body: { source: 'garmin' },
    });
    expect((await errorOf(invalid)).code).toBe('validation_failed');
  });
});
