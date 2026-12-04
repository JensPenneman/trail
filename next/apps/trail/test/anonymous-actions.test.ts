import { deriveSurface, renderTypeId } from '@keelwerk/core';
import { expect, test } from 'vitest';
import { productionVectors } from './support/production-vectors.ts';
import { useShadow } from './support/use-shadow.ts';
import { invokeInputOf, wireOf } from './support/wire-of.ts';

const started = useShadow();
const commandId = '0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7ff2';

/** The rules that let a caller of no kind through (an allow rule that names no principal or names the anonymous one), as the actions they cover. */
type RuleEntry = {
  effect: string;
  principal?: string | string[];
  subject: object;
  actions: string[];
};
const opened = (rules: Iterable<RuleEntry>) =>
  [...rules]
    .filter(
      (rule) =>
        rule.effect === 'allow' && [rule.principal ?? 'anonymous'].flat().includes('anonymous'),
    )
    .flatMap((rule) => {
      const { module, entity } = rule.subject as { module: string; entity: string };
      return rule.actions.map((action) => `${module}.${entity}.${action}`);
    });

test('the actions an anonymous caller can invoke over the general endpoints are these, and a call of each that passes validation stores nothing: a later public action cannot reopen what the deny rule closed unnoticed', async () => {
  const current = await started();
  const { surface } = deriveSurface(current.runtime.app, '2026-11-04');
  const declared = surface.actions
    .filter((action) => (action as { auth?: string }).auth === 'public')
    .map((action) => action.ref)
    .sort();
  const byRule = opened(
    current.runtime.app.registry.rules.values() as unknown as Iterable<RuleEntry>,
  );
  // Adding an action to either list means a review of what its failures store: that is what these lists are for.
  expect(declared).toEqual([
    'core.capabilities',
    'core.flag.evaluate',
    'core.me',
    'tracks.mirrorApply',
  ]);
  expect(byRule).toEqual(['core.commandReceipt.get', 'core.commandReceipt.watch']);
  // A call of each that passes validation (a refusal of its input would end before anything that could store a failure) and what it answers.
  const forged = invokeInputOf(wireOf(productionVectors.messages.ingest.body), 'a'.repeat(64));
  const calls: Record<string, [input: unknown, status: number]> = {
    'core.capabilities': [{}, 200],
    'core.commandReceipt.get': [{ ids: [renderTypeId('rcpt', commandId)] }, 200],
    'core.commandReceipt.watch': [{}, 501],
    'core.flag.evaluate': [{ key: 'made-up' }, 404],
    'core.me': [{}, 200],
    'tracks.mirrorApply': [forged, 403],
  };
  expect(Object.keys(calls).sort()).toEqual([...declared, ...byRule].sort());
  // The first calls make the limiter's rows of the caller; the rest of what a call may store is counted.
  for (const [action, [input]] of Object.entries(calls))
    await current.invoke(action, input, commandId);
  const before = await current.rowCounts();
  for (const [action, [input, status]] of Object.entries(calls)) {
    const answer = await current.invoke(action, input, commandId);
    expect(answer.status, action).toBe(status);
    expect(answer.status, `${action} is refused by validation`).not.toBe(422);
    expect(await current.rowCounts(), action).toEqual(before);
  }
  expect(before['trail.core__command_receipt']).toBe(0);
});
