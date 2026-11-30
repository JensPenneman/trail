import { deriveSurface } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { at, nullableTexts } from './support/mirror-checks.ts';
import { productionVectors } from './support/production-vectors.ts';
import { messageMacOf, type Wire } from './support/sign-message.ts';
import { clockStart, key } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';
import { invokeInputOf, wireOf } from './support/wire-of.ts';

const { ingest } = productionVectors.messages;
const mirrorApply = 'tracks.mirrorApply';
const commandId = '0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7ff1';

const started = useShadow();

/** The invoke input of a message signed with the test signer. */
const signed = (wire: Wire) => invokeInputOf(wire, messageMacOf(key, wire));

/** The error an invoke answer carries: its status, code and the reason of an unauthentic message. */
async function failureOf(answer: Response) {
  const body = (await answer.json()) as {
    ok: false;
    error: { code: string; details?: { reason: string } };
  };
  return { status: answer.status, code: body.error.code, reason: body.error.details?.reason };
}

describe('the framework invoke endpoint meets the same check as the route', {
  timeout: 120_000,
}, () => {
  test('production message passes and gets its receipt', async () => {
    const current = await started();
    const answer = await current.invoke(
      mirrorApply,
      invokeInputOf(wireOf(ingest.body), ingest.mac),
    );
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ ok: true, value: ingest.receipts.notSeeded });
  });

  test('a wrong MAC, another key id and a stale time are refused as unauthentic, each for its reason', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const wire = wireOf(ingest.body);
    const forged = invokeInputOf(wire, 'a'.repeat(64));
    expect(await failureOf(await current.invoke(mirrorApply, forged))).toEqual({
      status: 401,
      code: 'tracks.mirror_unauthentic',
      reason: 'bad_mac',
    });
    const unknown = await current.invoke(mirrorApply, signed({ ...wire, keyId: 'other-key' }));
    expect(await failureOf(unknown)).toMatchObject({ status: 401, reason: 'unknown_key' });
    expect(current.lines.filter((line) => line.message === 'secret revealed')).toHaveLength(1);
    const staleForged = invokeInputOf({ ...wire, sentAt: at(-301_000) }, 'a'.repeat(64));
    expect(await failureOf(await current.invoke(mirrorApply, staleForged))).toMatchObject({
      status: 401,
      reason: 'bad_mac',
    });
    for (const sentAt of [at(-301_000), at(301_000)]) {
      const stale = await current.invoke(mirrorApply, signed({ ...wire, sentAt }));
      expect(await failureOf(stale)).toMatchObject({ status: 401, reason: 'stale' });
    }
    await unchanged();
  });

  test('a MAC of 63 characters, or in upper case, is a validation error and nothing is written', async () => {
    const current = await started();
    const unchanged = await current.watch();
    const input = invokeInputOf(wireOf(ingest.body), ingest.mac);
    for (const mac of [ingest.mac.slice(0, 63), ingest.mac.toUpperCase()]) {
      const answer = await current.invoke(mirrorApply, { ...input, mac });
      expect(await failureOf(answer)).toMatchObject({ status: 422, code: 'core.validation' });
    }
    await unchanged();
  });

  test.each(nullableTexts)(
    'an empty %s is a validation error and nothing is written',
    async (name) => {
      const current = await started();
      const unchanged = await current.watch();
      const answer = await current.invoke(
        mirrorApply,
        signed({ ...wireOf(ingest.body), [name]: '' }),
      );
      expect(await failureOf(answer)).toMatchObject({ status: 422, code: 'core.validation' });
      await unchanged();
    },
  );

  test('a caller command id on a forged MAC is refused, and judged anew after the window', async () => {
    const current = await started();
    const wire = wireOf(ingest.body);
    const forged = await current.invoke(
      mirrorApply,
      invokeInputOf(wire, 'a'.repeat(64)),
      commandId,
    );
    expect(forged.status).toBe(401);
    // Inside the window the id still holds the refusal.
    const inside = await current.invoke(mirrorApply, signed(wire), commandId);
    expect(inside.ok).toBe(false);
    await current.runtime.advanceTo(clockStart.add({ minutes: 61 }));
    const later = { ...wire, sentAt: at(61 * 60_000) };
    const anew = await current.invoke(mirrorApply, signed(later), commandId);
    expect(anew.status).toBe(200);
    expect(await anew.json()).toMatchObject({ ok: true, value: { code: 'not_seeded' } });
  });
});

describe('the surface', { timeout: 120_000 }, () => {
  test('shows payload, receivedAt, rangeFrom and rangeTo as personal, and no other member', async () => {
    const current = await started();
    const { surface } = deriveSurface(current.runtime.app, '2026-11-04');
    const action = surface.actions.find((candidate) => candidate.ref === mirrorApply);
    const input = action?.input;
    if (input?.kind !== 'shape') throw new Error('the action has no shape input');
    const personal = Object.entries(input.fields)
      .filter(([, field]) => 'personal' in field && field.personal === true)
      .map(([name]) => name);
    expect(personal.sort()).toEqual(['payload', 'rangeFrom', 'rangeTo', 'receivedAt']);
    expect(action?.auth).toBe('public');
  });
});
