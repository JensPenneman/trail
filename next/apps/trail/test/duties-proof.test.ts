import { describe, expect, test } from 'vitest';
import { canary } from '../ops/proof-data.ts';
import { counts, useDutiesShadow } from './support/duties-kit.ts';
import { interceptDuties } from './support/intercept.ts';
import { imported, keysOf, numbersOnly, prove } from './support/prove-kit.ts';

const shadow = useDutiesShadow();
const stageNames = ['range deletion', 'device deletion', 'erasure'];

describe('the proof', () => {
  test('passes in a backend, tenant and key of its own, one duty after the other: its person is erased, its tenant archived and out of the pass, and the real tenant is as it was', async () => {
    const current = await imported(shadow);
    const real = await current.operator.invoke('tracks.seedStatus', {});
    const calls = interceptDuties(current.runtime.invoker);
    const run = await prove(current);
    expect(run.code).toBe(0);
    // The line holds these keys and no others; every count is a number, so is every duration.
    const [line] = run.printed as [Record<string, unknown> & { stages: Record<string, unknown>[] }];
    expect(run.printed).toHaveLength(1);
    expect(keysOf(line)).toEqual(['backend', 'counts', 'proof', 'realUnchanged', 'stages']);
    expect(line).toMatchObject({ proof: 'pass', backend: 'proof-1', realUnchanged: true });
    expect(line.counts).toEqual({
      persons: 0,
      devices: 0,
      hours: 0,
      rejects: 0,
      logEntries: 0,
      deliveries: 4,
      rangeDeletions: 0,
      removals: 2,
      requests: 1,
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    expect(numbersOnly(line.counts)).toBe(true);
    expect(line.stages.map((stage) => stage.stage)).toEqual(stageNames);
    for (const stage of line.stages) {
      expect(keysOf(stage)).toEqual(['counts', 'seconds', 'stage']);
      expect(typeof stage.seconds).toBe('number');
      expect(numbersOnly(stage.counts)).toBe(true);
    }
    // Each stage shows its duty alone: the range deletion leaves the upload's hours and both devices.
    expect(line.stages[0]?.counts).toMatchObject({ hours: 3, devices: 2, removals: 0 });
    expect(line.stages[1]?.counts).toMatchObject({ hours: 0, devices: 1, persons: 1, removals: 1 });
    // The made-up person and devices are erased in a tenant that is archived: it is listed by no query of the pass.
    expect(await run.tenants(false)).toEqual(['acme']);
    expect(await run.tenants(true)).toEqual(['acme', 'proof']);
    calls.seen.length = 0;
    await current.tick();
    expect(
      new Set(
        calls.seen
          .filter((call) => call.action === 'tracks.mirrorDuties')
          .map((call) => call.tenant),
      ).size,
    ).toBe(1);
    // The real tenant: its counts and its import record unchanged, still not seeded; and the canary is in no line of the log or the output.
    expect(await current.operator.invoke('tracks.seedStatus', {})).toEqual(real);
    expect(real).toMatchObject({ seeded: false, recordedAt: expect.anything() });
    expect(JSON.stringify([current.lines, run.printed])).not.toContain(canary);
    expect(await counts(current)).toMatchObject({ persons: 2, devices: 3 });
  });

  test('refuses before it writes anything unless the import is recorded and the shadow is not yet seeded, and a new proof is the next of its name', async () => {
    const plain = await shadow();
    const refused = await prove(plain);
    expect(refused).toMatchObject({ code: 1, printed: [{ proof: 'fail', code: 'not_recorded' }] });
    expect(await refused.backends()).toBe(1);
    const current = await imported(shadow);
    const first = await prove(current);
    expect(first.printed).toMatchObject([{ proof: 'pass', backend: 'proof-1' }]);
    expect((await prove(current)).printed).toMatchObject([{ proof: 'pass', backend: 'proof-2' }]);
    await current.markSeeded();
    expect((await prove(current)).printed).toEqual([{ proof: 'fail', code: 'already_seeded' }]);
    expect(await first.backends()).toBe(3);
  });

  test('fails when no duty is carried out, naming the first stage, or a message is not applied; archives its tenant all the same and never tries again', async () => {
    const current = await imported(shadow);
    let waited = 0;
    const stalled = await prove(current, {
      wait: async () => {
        waited += 1;
      },
    });
    // One check a minute and three ticks of the pass (one every ten minutes) at most for a stage.
    expect(waited).toBe(3 * 10);
    expect(stalled).toMatchObject({
      code: 1,
      printed: [
        {
          proof: 'fail',
          code: 'not_finished',
          stage: 'range deletion',
          realUnchanged: true,
          stages: [],
        },
      ],
    });
    expect(await stalled.tenants(false)).toEqual(['acme']);
    expect(await stalled.backends()).toBe(2);
    const deferred = await prove(current, { post: async () => ({ outcome: 'deferred' }) });
    expect(deferred).toMatchObject({
      code: 1,
      printed: [{ proof: 'fail', code: 'not_applied', stage: 'range deletion' }],
    });
    expect(await deferred.tenants(false)).toEqual(['acme']);
    expect(await deferred.backends()).toBe(3);
  });
});
