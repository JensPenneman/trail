import { describe, expect, test } from 'vitest';
import { at, nullableTexts, receiptFor } from './support/mirror-checks.ts';
import { observeLoads } from './support/observe-loads.ts';
import { productionVectors } from './support/production-vectors.ts';
import { bodyOf } from './support/sign-message.ts';
import { key, maxBodyBytes } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';
import { wireOf } from './support/wire-of.ts';

const started = useShadow();
const { ingest } = productionVectors.messages;

const refused = { error: 'tracks.mirror_unauthentic' };
const malformed = { error: 'malformed' };

describe('what is refused', () => {
  test('a changed digit of the MAC, and a valid MAC over another payload: 401, no receipt, nothing written', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const flipped = ingest.body.replace(/.(?="\}$)/, (digit) => (digit === '0' ? '1' : '0'));
    const swapped = JSON.stringify({ ...JSON.parse(ingest.body), payload: '{"locations":[]}' });
    for (const body of [flipped, swapped]) {
      expect(body).not.toBe(ingest.body);
      const answer = await current.post(body);
      expect(answer.status).toBe(401);
      expect(await answer.json()).toEqual(refused);
    }
    await unchanged();
  });

  test('a message that fails authentication causes no load of any row of the module', async () => {
    const current = await started();
    const loaded = observeLoads(current.runtime.adapter);
    const wire = wireOf(ingest.body);
    const flipped = ingest.body.replace(/.(?="\}$)/, (digit) => (digit === '0' ? '1' : '0'));
    const bodies = [
      flipped,
      bodyOf(key, { ...wire, keyId: 'other-key' }),
      bodyOf(key, { ...wire, sentAt: at(301_000) }),
    ];
    for (const body of bodies) expect((await current.post(body)).status).toBe(401);
    expect(loaded).toEqual([]);
    // The observation works: an authentic message loads its delivery row and the seed state.
    await current.post(bodyOf(key, { ...wire, sentAt: at(0) }));
    expect(loaded).toEqual(['tracks.mirrorDelivery', 'tracks.seedState']);
  });

  test('a MAC of 63 characters, or in upper case, is malformed at the route', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const mac = ingest.mac;
    for (const bad of [mac.slice(0, 63), mac.toUpperCase()]) {
      const answer = await current.post(ingest.body.replace(mac, bad));
      expect(answer.status).toBe(400);
      expect(await answer.json()).toEqual(malformed);
    }
    await unchanged();
  });

  test('another key id is refused as unknown, and the key is never revealed for it', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const wire = { ...wireOf(ingest.body), keyId: 'other-key' };
    const answer = await current.post(bodyOf(key, wire));
    expect(answer.status).toBe(401);
    expect(await answer.json()).toEqual(refused);
    expect(current.lines.filter((line) => line.message === 'secret revealed')).toEqual([]);
    await unchanged();
  });

  test('a time of sending 5 minutes 1 second off the clock is stale, and 5 minutes is not', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const wire = wireOf(ingest.body);
    for (const sentAt of [at(-301_000), at(301_000)]) {
      const stale = { ...wire, sentAt };
      const answer = await current.post(bodyOf(key, stale));
      expect(answer.status).toBe(401);
      expect(await answer.json()).toEqual(refused);
    }
    await unchanged();
    for (const sentAt of [at(-300_000), at(300_000)]) {
      const edge = { ...wire, sentAt };
      const answer = await current.post(bodyOf(key, edge));
      expect(await answer.json()).toEqual(receiptFor(edge, 'deferred', 'not_seeded'));
    }
  });

  test('a row that waited an hour in production queue is accepted: its receivedAt is no part of the check', async () => {
    const current = await started();
    const wire = { ...wireOf(ingest.body), sentAt: at(0), receivedAt: at(-3_600_000) };
    const answer = await current.post(bodyOf(key, wire));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(receiptFor(wire, 'deferred', 'not_seeded'));
  });

  test('a nullable member that is empty text is malformed, one by one', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const wire = wireOf(ingest.body);
    for (const name of nullableTexts) {
      const answer = await current.post(bodyOf(key, { ...wire, [name]: '' }));
      expect(answer.status, name).toBe(400);
      expect(await answer.json()).toEqual(malformed);
    }
    await unchanged();
  });

  test('a body that is not a message of the wire format is malformed', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const message = JSON.parse(ingest.body) as Record<string, unknown>;
    const { mac: _mac, ...withoutMac } = message;
    const { rangeTo: _rangeTo, ...withoutRangeTo } = message;
    const bodies = [
      JSON.stringify(withoutMac),
      JSON.stringify(withoutRangeTo),
      JSON.stringify({ ...message, extra: 1 }),
      JSON.stringify({ ...message, v: 2 }),
      JSON.stringify({ ...message, v: '1' }),
      JSON.stringify({ ...message, kind: 'purge' }),
      JSON.stringify({ ...message, productionLogId: '7' }),
      JSON.stringify({ ...message, productionLogId: 1.5 }),
      JSON.stringify({ ...message, personId: 7 }),
      JSON.stringify({ ...message, sentAt: '2026-11-30T12:02:00Z' }),
      JSON.stringify({ ...message, receivedAt: '2026-11-30T12:02:00.0000Z' }),
      JSON.stringify([message]),
      'null',
    ];
    for (const body of bodies) {
      const answer = await current.post(body);
      expect(answer.status, body).toBe(400);
      expect(await answer.json()).toEqual(malformed);
    }
    await unchanged();
  });

  test('text that is no JSON and bytes that are no UTF-8 are malformed, and none of it reaches a log', async () => {
    const current = await started();
    const canary = 'canary-8f3a91';
    for (const body of [
      `{"payload":"${canary}`,
      Uint8Array.of(0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d),
    ]) {
      const answer = await current.post(body);
      expect(answer.status).toBe(400);
      expect(await answer.json()).toEqual(malformed);
    }
    expect(JSON.stringify(current.lines)).not.toContain(canary);
  });

  test('only a POST on /apply is served: GET answers 405, another path 404', async () => {
    const current = await started();
    const get = await current.send('/_mirror/v1/apply', { method: 'GET' });
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
    const other = await current.post(ingest.body, '/_mirror/v1/other');
    expect(other.status).toBe(404);
    const root = await current.post(ingest.body, '/_mirror/v1/');
    expect(root.status).toBe(404);
  });
});

describe('the size of a body', () => {
  test('a body of 13 MiB and one byte is refused before the route, and a payload of 6 MiB of quotes is accepted', async () => {
    const current = await started();
    const over = await current.post('a'.repeat(maxBodyBytes + 1));
    expect(over.status).toBe(413);
    expect(JSON.stringify(await over.json())).toContain('core.payload_too_large');
    const wire = { ...wireOf(ingest.body), payload: '"'.repeat(6 * 1024 * 1024), sentAt: at(0) };
    const body = bodyOf(key, wire);
    expect(body.length).toBeGreaterThan(12_000_000);
    expect(body.length).toBeLessThan(maxBodyBytes);
    const answer = await current.post(body);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(receiptFor(wire, 'deferred', 'not_seeded'));
  });
});
