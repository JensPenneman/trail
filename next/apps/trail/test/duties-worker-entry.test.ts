import { describe, expect, test } from 'vitest';
import {
  counts,
  recordBetaDeletion,
  recordDeletions,
  seedWithImportedHour,
  useDutiesShadow,
} from './support/duties-kit.ts';
import { interceptDuties } from './support/intercept.ts';

const shadow = useDutiesShadow();

describe('the duties worker and a tenant it cannot enter', () => {
  test('ends the pass of the tenant whose entry is refused only: the other tenant carries out its duties, one line without an id says so, and the next tick enters the first again', async () => {
    const current = await shadow({ second: true });
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const beta = await recordBetaDeletion(current);
    const acme = current.runtime.tenants.acme.id;
    const calls = interceptDuties(current.runtime.invoker);
    calls.refuse('core.tenant.enter', 'forced.failure', {
      times: 1,
      input: (input) => (input as { id?: string }).id === acme,
    });
    await current.tick(1);
    const stopped = () =>
      current.lines.filter((line) => line.message === 'a duties pass could not start');
    expect(stopped().map((line) => line.fields)).toEqual([{ code: 'forced.failure' }]);
    expect(JSON.stringify(stopped())).not.toContain(acme);
    expect(calls.count('core.tenant.enter')).toBe(2);
    // Beta's removal is purged although acme's entry came first and failed; acme's duties wait.
    expect(await beta.invoke('tracks.mirrorDuties', {})).toMatchObject({ destructionsWaiting: 0 });
    expect(await counts(current)).toMatchObject({ destructionsWaiting: 2 });
    await current.tick();
    expect(calls.count('core.tenant.enter')).toBe(3);
    expect(await counts(current)).toMatchObject({
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    expect(stopped()).toHaveLength(1);
  });
});
