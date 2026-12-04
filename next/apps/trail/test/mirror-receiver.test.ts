import { describe, expect, test } from 'vitest';
import { members, membersOfKind, spare } from './support/members-of-kind.ts';
import { at, receiptFor } from './support/mirror-checks.ts';
import { productionVectors } from './support/production-vectors.ts';
import { bodyOf, messageMacOf } from './support/sign-message.ts';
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

/** A message as a later attempt of production sends it: signed anew with a later time, so it has a MAC of its own and is decided anew. */
const resent = (body: string) => ({ ...wireOf(body), sentAt: at(-30_000) });
/** What the seeded shadow answers a later attempt of a message that names a device or a person it does not know. */
const whenUnknown = (message: (typeof vectors)[number][1]) => {
  const { outcome, code } =
    'unknown' in message.receipts
      ? message.receipts.unknown
      : { outcome: 'deferred', code: 'device_unknown' };
  return receiptFor(resent(message.body), outcome, code);
};

describe('production messages', () => {
  test('the test signer makes production MACs and receipts', () => {
    for (const [, message] of vectors) {
      const wire = wireOf(message.body);
      expect(messageMacOf(key, wire)).toBe(message.mac);
      expect(bodyOf(key, wire)).toBe(message.body);
      expect(receiptFor(wire, 'deferred', 'not_seeded')).toEqual(message.receipts.notSeeded);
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
    for (const [kind, message] of vectors) {
      const seeded = await current.post(bodyOf(key, resent(message.body)));
      expect(await seeded.json(), kind).toEqual(whenUnknown(message));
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

describe('what is decided', () => {
  test('two attempts of one row get different receipts, each verifying against its own MAC only, and each is decided anew', async () => {
    const current = await started();
    const first = { ...wireOf(ingest.body), sentAt: at(-60_000) };
    const second = { ...first, sentAt: at(-30_000) };
    const early = (await (await current.post(bodyOf(key, first))).json()) as { mac: string };
    expect(early).toEqual(receiptFor(first, 'deferred', 'not_seeded'));
    await current.markSeeded();
    const late = (await (await current.post(bodyOf(key, second))).json()) as { mac: string };
    expect(late).toEqual(receiptFor(second, 'deferred', 'device_unknown'));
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
    expect(await (await current.post(bodyOf(key, resent(ingest.body)))).json()).toEqual(
      whenUnknown(ingest),
    );
  });

  test('a message is refused as members when it lacks a member production always sets for its kind or has one production never sets, in every kind and for every member', async () => {
    const current = await started();
    const unchanged = await current.watch();
    for (const { kind, body, always, sometimes } of membersOfKind) {
      const wire = wireOf(body);
      for (const member of members) {
        const present = wire[member] !== null;
        const changed = { ...wire, [member]: present ? null : spare[member] };
        const answer = (await (await current.post(bodyOf(key, changed))).json()) as {
          code: string;
        };
        const refused = present
          ? always.includes(member)
          : !always.includes(member) && !sometimes.includes(member);
        expect(answer.code, `${kind} ${present ? 'without' : 'with'} ${member}`).toBe(
          refused ? 'members' : 'not_seeded',
        );
      }
    }
    await unchanged();
  });
});
