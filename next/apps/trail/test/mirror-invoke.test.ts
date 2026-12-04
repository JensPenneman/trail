import { deriveSurface } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { at } from './support/mirror-checks.ts';
import { productionVectors } from './support/production-vectors.ts';
import { messageMacOf } from './support/sign-message.ts';
import { key, type Shadow } from './support/start-shadow.ts';
import { useShadow } from './support/use-shadow.ts';
import { invokeInputOf, wireOf } from './support/wire-of.ts';

const { ingest } = productionVectors.messages;
const mirrorApply = 'tracks.mirrorApply';
const commandId = '0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7ff1';
const wire = wireOf(ingest.body);

const started = useShadow();

/** The calls an anonymous caller can make to the general endpoints with this action: forged, signed with the right key (a leaked one), with a command id of the caller's own, and under another key id. */
const calls = (shadow: Shadow) => {
  const signed = (changes: Partial<typeof wire>) => {
    const message = { ...wire, ...changes, sentAt: at(0) };
    return invokeInputOf(message, messageMacOf(key, message));
  };
  const forged = invokeInputOf(wire, 'a'.repeat(64));
  return [
    () => shadow.invoke(mirrorApply, forged),
    () => shadow.invoke(mirrorApply, forged, commandId),
    () => shadow.invoke(mirrorApply, signed({})),
    () => shadow.invoke(mirrorApply, signed({}), commandId),
    () => shadow.invoke(mirrorApply, signed({ keyId: 'other-key' })),
  ];
};

/** The call with the right key, the strongest an anonymous caller could make (a leaked key). */
const signedInput = invokeInputOf(
  { ...wire, sentAt: at(0) },
  messageMacOf(key, { ...wire, sentAt: at(0) }),
);

/** What a caller can add to a call to claim the route's transport `web`, which the deny rule lets through: in the query, in a header, in the body or in the item of a batch. */
const claims = [
  { name: 'a query parameter', query: '?transport=web' },
  { name: 'the header x-transport', headers: { 'x-transport': 'web' } },
  { name: 'the header keelwerk-transport', headers: { 'keelwerk-transport': 'web' } },
  { name: 'the header transport', headers: { transport: 'web' } },
  { name: 'a body member transport', members: { transport: 'web' } },
  { name: 'a body member carrier', members: { carrier: { transport: 'web' } } },
];

/** What a refused call answers: its status and code. */
async function refusal(answer: Response) {
  const body = (await answer.json()) as { ok: false; error: { code: string } };
  return { status: answer.status, code: body.error.code };
}

describe('the mirror action over the general endpoints, which any caller on the network may use', () => {
  test('the invoke endpoint refuses every call, even one signed with the right key, and nothing is stored: no receipt, no row in any table', async () => {
    const current = await started();
    // The first calls of each kind make the rate limiter's rows of the caller; they are as many however many follow.
    for (const call of calls(current)) await call();
    const before = await current.rowCounts();
    for (let round = 0; round < 3; round += 1) {
      for (const call of calls(current)) {
        expect(await refusal(await call())).toEqual({ status: 403, code: 'core.forbidden' });
      }
      const invalid = invokeInputOf(wire, ingest.mac);
      const answer = await current.invoke(mirrorApply, { ...invalid, mac: 'bad' }, commandId);
      expect(await refusal(answer)).toEqual({ status: 422, code: 'core.validation' });
    }
    for (const { name, query = '', headers, members } of claims) {
      const answer = await current.send(`/_keelwerk/v1/invoke${query}`, {
        body: JSON.stringify({ action: mirrorApply, input: signedInput, ...members }),
        ...(headers === undefined ? {} : { headers }),
      });
      expect(await refusal(answer), name).toEqual({ status: 403, code: 'core.forbidden' });
    }
    expect(await current.rowCounts()).toEqual(before);
    expect(before['trail.core__command_receipt']).toBe(0);
  });

  test('a batch of 20 is refused call by call, and nothing is stored', async () => {
    const current = await started();
    const invocations = Array.from({ length: 20 }, (_, index) => ({
      action: mirrorApply,
      input: invokeInputOf(wire, 'a'.repeat(64)),
      ...(index % 2 === 0
        ? { commandId: `${commandId.slice(0, -2)}${String(index).padStart(2, '0')}` }
        : {}),
    }));
    const batch = () =>
      current.send('/_keelwerk/v1/batch', { body: JSON.stringify({ invocations }) });
    await batch();
    const before = await current.rowCounts();
    const { results } = (await (await batch()).json()) as {
      results: { ok: boolean; error: { code: string } }[];
    };
    expect(results.map((result) => [result.ok, result.error.code])).toEqual(
      Array.from({ length: 20 }, () => [false, 'core.forbidden']),
    );
    for (const { name, query = '', headers, members } of claims) {
      const answer = await current.send(`/_keelwerk/v1/batch${query}`, {
        body: JSON.stringify({
          invocations: [{ action: mirrorApply, input: signedInput, ...members }],
        }),
        ...(headers === undefined ? {} : { headers }),
      });
      const { results } = (await answer.json()) as { results: { error: { code: string } }[] };
      expect(
        results.map((result) => result.error.code),
        name,
      ).toEqual(['core.forbidden']);
    }
    expect(await current.rowCounts()).toEqual(before);
    expect(before['trail.core__command_receipt']).toBe(0);
  });

  test('the live endpoint is not served', async () => {
    const current = await started();
    const upgrade = {
      upgrade: 'websocket',
      connection: 'upgrade',
      'sec-websocket-protocol': 'keelwerk.live.v1',
      'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
    };
    const answer = await current.runtime.fetch(
      new Request('http://shadow.test/_keelwerk/v1/live', { headers: upgrade }),
    );
    expect(await refusal(answer)).toEqual({ status: 404, code: 'core.not_found' });
  });
});

describe('the surface', () => {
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
