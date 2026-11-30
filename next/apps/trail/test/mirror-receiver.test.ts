import { describe, expect, test } from 'vitest';
import { at, receiptFor } from './support/mirror-checks.ts';
import { productionVectors } from './support/production-vectors.ts';
import { bodyOf, messageMacOf, type Wire } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';
import { wireOf } from './support/wire-of.ts';

const started = useShadow();
const { ingest, deleteRange, deleteDevice, erasePerson } = productionVectors.messages;
const vectors = [
  ['ingest', ingest],
  ['delete_range', deleteRange],
  ['delete_device', deleteDevice],
  ['erase_person', erasePerson],
] as const;

describe('production messages', { timeout: 120_000 }, () => {
  test('the test signer makes production MACs and receipts', () => {
    for (const [, message] of vectors) {
      const wire = wireOf(message.body);
      expect(messageMacOf(key, wire)).toBe(message.mac);
      expect(bodyOf(key, wire)).toBe(message.body);
      expect(receiptFor(wire, 'deferred', 'not_seeded')).toEqual(message.receipts.notSeeded);
      expect(receiptFor(wire, 'deferred', 'not_built')).toEqual(message.receipts.notBuilt);
    }
  });

  test('each kind, as production builds and signs it, gets the receipt production verifies', async () => {
    const current = await started();
    for (const [, message] of vectors) {
      const unseeded = await current.post(message.body);
      expect(unseeded.status).toBe(200);
      expect(unseeded.headers.get('content-type')).toContain('application/json');
      expect(await unseeded.json()).toEqual(message.receipts.notSeeded);
    }
    await current.markSeeded();
    for (const [, message] of vectors) {
      const seeded = await current.post(message.body);
      expect(await seeded.json()).toEqual(message.receipts.notBuilt);
    }
    // The upload's content is in no log line.
    expect(JSON.stringify(current.lines)).not.toMatch(/café|device_id|Feature/);
  });

  test('the key is revealed once for a check, with its reason', async () => {
    const current = await started();
    await current.post(ingest.body);
    const reveals = current.lines.filter((line) => line.message === 'secret revealed');
    expect(reveals.map((line) => line.fields.reason)).toEqual(['mirror message check']);
  });
});

describe('what is decided', { timeout: 120_000 }, () => {
  test('two attempts of one row get different receipts, each verifying against its own MAC only, and each is decided anew', async () => {
    const current = await started();
    const first = { ...wireOf(ingest.body), sentAt: at(-60_000) };
    const second = { ...first, sentAt: at(-30_000) };
    const early = (await (await current.post(bodyOf(key, first))).json()) as { mac: string };
    expect(early).toEqual(receiptFor(first, 'deferred', 'not_seeded'));
    await current.markSeeded();
    const late = (await (await current.post(bodyOf(key, second))).json()) as { mac: string };
    expect(late).toEqual(receiptFor(second, 'deferred', 'not_built'));
    expect(early.mac).not.toBe(late.mac);
    expect(receiptFor(second, 'deferred', 'not_seeded').mac).not.toBe(early.mac);
  });

  test('before the seed every kind is deferred as not_seeded and nothing is written; after markSeeded the resend is decided', async () => {
    const current = await started();
    const unchanged = await current.watch();
    for (const [, message] of vectors) {
      const answer = await (await current.post(message.body)).json();
      expect(answer).toEqual(message.receipts.notSeeded);
    }
    await unchanged();
    await current.markSeeded();
    await current.markSeeded();
    expect(await current.rows('tracks.seedState')).toHaveLength(1);
    expect(await (await current.post(ingest.body)).json()).toEqual(ingest.receipts.notBuilt);
  });

  test('a kind round 1 has not built is deferred as not_built, never applied or refused, and nothing is written', async () => {
    const current = await started();
    await current.markSeeded();
    const unchanged = await current.watch();
    for (const [kind, message] of vectors) {
      const answer = await (await current.post(message.body)).json();
      expect(answer, kind).toEqual(message.receipts.notBuilt);
    }
    await unchanged();
  });

  test('a message without the members its kind needs is refused as members, with a receipt, and nothing is written', async () => {
    const current = await started();
    await current.markSeeded();
    const unchanged = await current.watch();
    const wire = wireOf(ingest.body);
    const lacking: Wire[] = [
      { ...wire, deviceId: null },
      { ...wire, payload: null },
      { ...wire, receivedAt: null },
      { ...wire, kind: 'erase_person' },
      { ...wireOf(deleteRange.body), rangeTo: null },
      { ...wireOf(deleteDevice.body), deviceId: null },
    ];
    for (const message of lacking) {
      const answer = await (await current.post(bodyOf(key, message))).json();
      expect(answer).toEqual(receiptFor(message, 'refused', 'members'));
    }
    await unchanged();
  });
});
