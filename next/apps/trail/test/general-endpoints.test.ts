import { deriveSurface } from '@keelwerk/core';
import { expect, test } from 'vitest';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

/** The principals a call over the general endpoints can have: nobody, a person signed in, and a person whose credential carries claims of scope and devices (as an API token's does). */
const principals: [name: string, header: Record<string, string>][] = [
  ['anonymous', {}],
  [
    'a signed-in person',
    { 'x-test-principal': JSON.stringify({ subject: 'person-1', roles: [], claims: {} }) },
  ],
  [
    'a credential with claims',
    {
      'x-test-principal': JSON.stringify({
        subject: 'person-1',
        roles: [],
        claims: { scopes: ['*'], devices: null },
      }),
    },
  ],
];

test('no action of any module succeeds over invoke, batch or subscribe, for anyone the host can name, and nothing is stored', async () => {
  const current = await started();
  const { surface } = deriveSurface(current.runtime.app, '2026-11-04');
  const refs = surface.actions.map((action) => action.ref).sort();
  // The core's own actions are among them (core.me, core.capabilities), and so are the modules'.
  expect(refs).toEqual(
    expect.arrayContaining(['core.capabilities', 'core.me', 'tracks.mirrorApply']),
  );
  // The limiter's own rows (the rate buckets of the caller's address) are the one thing a refused call may store.
  const stored = async () =>
    Object.fromEntries(
      Object.entries(await current.rowCounts()).filter(([table]) => !/kw_rate_buckets/.test(table)),
    );
  const before = await stored();
  const succeeded: string[] = [];
  for (const [name, header] of principals) {
    const post = (path: string, body: unknown) =>
      current.send(path, { body: JSON.stringify(body), headers: header });
    for (const action of refs) {
      const input = {};
      const answers = [
        ['invoke', await post('/_keelwerk/v1/invoke', { action, input })],
        ['subscribe', await post('/_keelwerk/v1/subscribe', { action, input })],
      ] as const;
      for (const [endpoint, answer] of answers) {
        if (answer.ok) succeeded.push(`${name} ${endpoint} ${action}`);
      }
    }
    const batch = await post('/_keelwerk/v1/batch', {
      invocations: refs.slice(0, 20).map((action) => ({ action, input: {} })),
    });
    const { results } = (await batch.json()) as { results: { error?: unknown }[] };
    results.forEach((result, index) => {
      if (result.error === undefined) succeeded.push(`${name} batch ${refs[index]}`);
    });
  }
  expect(succeeded).toEqual([]);
  expect(await stored()).toEqual(before);
});

test('the rule that closes them names the anonymous and the signed-in caller, every action, and the host transport', async () => {
  const current = await started();
  const rule = current.runtime.app.registry.rules.get('trail.noActionsOverGeneralEndpoints');
  expect(rule).toMatchObject({
    effect: 'deny',
    principal: ['anonymous', 'user'],
    subject: { transports: ['http'] },
    actions: ['*'],
  });
});
