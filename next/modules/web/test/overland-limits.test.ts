import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { feature, phone } from './support/phone-kit.ts';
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
const wrong = `trl_${'B'.repeat(43)}`;
const empty = { locations: [] };
const okAnswer = '{"result":"ok"}';

describe('the limit on failed tokens', () => {
  test('refuses an address after 30 failures in ten minutes, in either form of the token, and never a valid token', async () => {
    const api = await started();
    const { credentials } = await make(api, ada, { name: 'Phone' });
    const token = credentials.accessToken;
    const from = '198.51.100.9';
    for (let at = 1; at <= 30; at += 1) {
      const answer = await phone(api, wrong, { body: empty, from });
      expect(answer.status, `failure ${at}`).toBe(401);
    }
    // The thirty-first failure is told to wait, whichever way it comes.
    const tooMany = await phone(api, wrong, { body: empty, from });
    expect(tooMany.status).toBe(429);
    expect(Number(tooMany.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await tooMany.json()).toEqual({ error: 'Too many requests — try again in a minute' });
    expect(
      (await phone(api, undefined, { body: empty, from, query: `?token=${wrong}` })).status,
    ).toBe(429);
    // The valid token of the same address is not refused: not for an upload, the probe or the query form.
    expect(await (await phone(api, token, { body: empty, from })).text()).toBe(okAnswer);
    expect((await phone(api, token, { method: 'GET', from })).status).toBe(200);
    expect(
      await (await phone(api, undefined, { body: empty, from, query: `?token=${token}` })).text(),
    ).toBe(okAnswer);
    // Another address has its own budget of failures.
    expect((await phone(api, wrong, { body: empty, from: '198.51.100.10' })).status).toBe(401);
    // Time passes: the window of ten minutes ends and the address may fail again.
    api.now.at = api.now.at.add({ minutes: 10 });
    expect((await phone(api, wrong, { body: empty, from })).status).toBe(401);
  });

  test('more than 1200 failed tokens in the query from one address do not refuse a valid token in the query', async () => {
    const api = await started();
    const { credentials } = await make(api, ada, { name: 'Phone' });
    const from = '198.51.100.20';
    for (let at = 0; at < 1250; at += 1)
      await phone(api, undefined, { body: empty, from, query: `?token=${wrong}` });
    expect(
      await (
        await phone(api, undefined, {
          body: empty,
          from,
          query: `?token=${credentials.accessToken}`,
        })
      ).text(),
    ).toBe(okAnswer);
  });

  test('a flood of failures from every address uses nothing of what a valid upload needs', async () => {
    const api = await started();
    const { credentials } = await make(api, ada, { name: 'Phone' });
    for (let at = 0; at < 40; at += 1)
      await phone(api, wrong, { body: empty, from: `203.0.113.${at}` });
    for (let at = 0; at < 40; at += 1)
      await phone(api, wrong, { body: empty, from: '203.0.113.99' });
    expect(
      await (
        await phone(api, credentials.accessToken, { body: empty, from: '203.0.113.99' })
      ).text(),
    ).toBe(okAnswer);
  });
});

describe('the limit on refused key-shaped tokens', () => {
  // The shape of an API key's secret: `kwk_`, 26 and 52 base32 characters. Refused, it is a failed token like any other.
  const key = `kwk_${'a'.repeat(26)}_${'b'.repeat(52)}`;

  test('a key-shaped token in the query: each refusal is the answer it was, the 31st is told to wait', async () => {
    const api = await started();
    const from = '198.51.100.40';
    for (let at = 1; at <= 30; at += 1) {
      const answer = await phone(api, undefined, { body: empty, from, query: `?token=${key}` });
      expect(answer.status, `key ${at}`).toBe(401);
      expect(await answer.json()).toEqual({ error: 'Invalid access token' });
    }
    const tooMany = await phone(api, undefined, { body: empty, from, query: `?token=${key}` });
    expect(tooMany.status).toBe(429);
    expect(Number(tooMany.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  test('a wrong device token and a refused key-shaped token share one count of the address', async () => {
    const api = await started();
    const from = '198.51.100.41';
    for (let at = 1; at <= 15; at += 1) {
      expect((await phone(api, wrong, { body: empty, from })).status).toBe(401);
      expect(
        (await phone(api, undefined, { body: empty, from, query: `?token=${key}` })).status,
      ).toBe(401);
    }
    expect(
      (await phone(api, undefined, { body: empty, from, query: `?token=${wrong}` })).status,
    ).toBe(429);
    expect(
      (await phone(api, undefined, { body: empty, from, query: `?token=${key}` })).status,
    ).toBe(429);
  });

  test('the count of the address is stepped out of by the ten minutes of the window, not by waiting', async () => {
    const api = await started();
    const from = '198.51.100.42';
    for (let at = 1; at <= 30; at += 1)
      await phone(api, undefined, { body: empty, from, query: `?token=${key}` });
    expect(
      (await phone(api, undefined, { body: empty, from, query: `?token=${key}` })).status,
    ).toBe(429);
    api.now.at = api.now.at.add({ minutes: 10 });
    expect(
      (await phone(api, undefined, { body: empty, from, query: `?token=${key}` })).status,
    ).toBe(401);
  });
});

describe('the limit per device', () => {
  test('refuses the 301st upload of a device within a minute and no other device', async () => {
    const api = await started();
    const mine = await make(api, ada, { name: 'Mine' });
    const other = await make(api, bob, { name: 'Other' });
    for (let at = 1; at <= 300; at += 1) {
      const answer = await phone(api, mine.credentials.accessToken, {
        body: { locations: [feature(`2026-12-04T10:${String(at % 60).padStart(2, '0')}:00Z`)] },
      });
      expect(answer.status, `upload ${at}`).toBe(200);
    }
    const refused = await phone(api, mine.credentials.accessToken, { body: empty });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await phone(api, other.credentials.accessToken, { body: empty })).status).toBe(200);
    // The probe is no upload: it is not counted.
    expect((await phone(api, mine.credentials.accessToken, { method: 'GET' })).status).toBe(200);
    // The uploads armed the days' refresh of the device: moving time through the runtime runs it now,
    // between the steps, instead of in the background while the next upload is made.
    await api.runtime.advanceTo(api.now.at.add({ minutes: 1 }));
    expect((await phone(api, mine.credentials.accessToken, { body: empty })).status).toBe(200);
  });
});
