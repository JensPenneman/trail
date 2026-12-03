import { describe, expect, test } from 'vitest';
import { runPass } from '../ops/run-pass.ts';
import {
  counts,
  recordDeletions,
  seedWithImportedHour,
  tenantEnv,
  useDutiesShadow,
} from './support/duties-kit.ts';
import { deviceIdOf, personId } from './support/upload-message.ts';

const shadow = useDutiesShadow();
type Current = Awaited<ReturnType<typeof shadow>>;

/** The hand run of the pass against the shadow, as its own operator; `wrap` may replace an invocation. */
async function byHand(
  current: Current,
  wrap: (action: string) => Promise<never> | undefined = () => undefined,
) {
  const printed: string[] = [];
  const code = await runPass(tenantEnv(current), (text) => printed.push(text), {
    open: async () => ({
      invoke: (action, input, options) =>
        wrap(action) ?? current.operator.invoke(action as never, input as never, options),
      stop: async () => {},
    }),
  });
  return { code, printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>) };
}

describe('the pass by hand (the ops program)', () => {
  test('carries out what is owed as the worker does, prints counts and codes only, and finds nothing to do the second time', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const first = await byHand(current);
    expect(first).toEqual({
      code: 0,
      printed: [
        {
          rechecked: 0,
          owed: { erasures: 1, destructions: 2, rangeDeletions: 2 },
          purges: 2,
          scans: 3,
          asked: 1,
          failed: [],
        },
      ],
    });
    const line = JSON.stringify(first.printed);
    for (const id of [personId, deviceIdOf(1), deviceIdOf(3)]) expect(line).not.toContain(id);
    await current.erase();
    expect(await byHand(current)).toEqual({
      code: 0,
      printed: [
        {
          rechecked: 0,
          owed: { erasures: 0, destructions: 0, rangeDeletions: 0 },
          purges: 0,
          scans: 0,
          asked: 0,
          failed: [],
        },
      ],
    });
  });

  test('exits 1 with the failure codes when a duty fails, and with the code of the refusal when the tenant cannot be reached', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const failing = await byHand(current, (action) =>
      action === 'tracks.purgeRemoved'
        ? Promise.reject(Object.assign(new Error('refused'), { code: 'forced.failure' }))
        : undefined,
    );
    expect(failing.code).toBe(1);
    expect(failing.printed).toMatchObject([{ failed: ['forced.failure'], purges: 1, asked: 0 }]);
    expect(await counts(current)).toMatchObject({ destructionsWaiting: 2, erasuresWaiting: 1 });
    const printed: string[] = [];
    const unreachable = await runPass(tenantEnv(current), (text) => printed.push(text), {
      open: () => Promise.reject(Object.assign(new Error('held'), { code: 'core.unavailable' })),
    });
    expect([unreachable, printed]).toEqual([1, ['{"code":"core.unavailable"}']]);
  });

  test('two passes at once on one tenant end as one pass does, and ask the erasure once', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const both = await Promise.all([byHand(current), byHand(current)]);
    expect(both.map((one) => one.printed.length)).toEqual([1, 1]);
    await current.erase();
    expect(await counts(current)).toMatchObject({
      persons: 1,
      devices: 1,
      hours: 1,
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    const asked = await current.query(
      "select count(*) as n from trail.core__command_receipt where action = 'core.eraseSubject'",
    );
    expect(asked).toEqual([{ n: 1 }]);
  });
});
