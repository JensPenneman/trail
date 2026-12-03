import { renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { tracksDuties } from '../duties/tracks-duties.ts';
import { erasePersonWire } from './support/deletion-message.ts';
import {
  bystander,
  counts,
  recordBetaDeletion,
  recordDeletions,
  seedWithImportedHour,
  useDutiesShadow,
} from './support/duties-kit.ts';
import { interceptDuties } from './support/intercept.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { deviceIdOf, personId } from './support/upload-message.ts';

const shadow = useDutiesShadow();
const warned = (current: Awaited<ReturnType<typeof shadow>>) =>
  current.lines.filter((line) => line.message === 'a duties pass met a failure');
const hours = (n: number) => n * 60;

describe('the duties worker', () => {
  test('starts at once, schedules its first pass a minute on, and runs in the app (role all), not in the ops program (role serve)', async () => {
    const current = await shadow();
    expect(current.timers.pending()).toBeGreaterThan(0);
    // Nothing is due at the start: the pass has not run, and nothing was logged.
    expect(await current.timers.fire()).toBe(0);
    expect(current.lines.filter((line) => /duties/.test(line.message))).toEqual([]);
    expect(tracksDuties().roles).toEqual(['work']);
  });

  test('enters each tenant once, again after 11 hours, and once more on a refused entry, retrying that call once', async () => {
    const current = await shadow({ second: true });
    const calls = interceptDuties(current.runtime.invoker);
    await current.tick(1);
    expect(calls.count('core.tenant.enter')).toBe(2);
    await current.tick(hours(10));
    expect(calls.count('core.tenant.enter')).toBe(2);
    await current.tick(hours(1) + 1);
    expect(calls.count('core.tenant.enter')).toBe(4);
    calls.refuse('tracks.mirrorDuties', 'core.tenant_not_entered', {
      times: 1,
      tenant: renderTypeId('tnt', current.runtime.tenants.acme.id),
    });
    calls.seen.length = 0;
    await current.tick();
    // One entry for the refusal, and its call once more: three reads in all, for two tenants.
    expect(calls.count('core.tenant.enter')).toBe(1);
    expect(calls.count('tracks.mirrorDuties')).toBe(3);
  });

  test('reads the sync list and the duties and writes nothing when nothing waits, and skips a tick that falls in a pass', async () => {
    const current = await shadow();
    const calls = interceptDuties(current.runtime.invoker);
    await current.tick(1);
    const idle = await current.watch();
    calls.seen.length = 0;
    const held = calls.holdNext('tracks.mirrorDuties');
    current.advance(10);
    await current.timers.fire();
    await held.reached;
    // The pass is in flight and its next tick comes late: it starts nothing.
    current.advance(25);
    await current.timers.fire();
    held.release();
    await current.duties.settled();
    expect(calls.seen.map((call) => call.action)).toEqual([
      'core.tenant.query',
      'tracks.recheckRemovals',
      'tracks.mirrorDuties',
    ]);
    await idle();
    // The skipped ticks are not made up: the next pass is the first tick still to come.
    await current.timers.fire();
    await current.duties.settled();
    expect(calls.count('core.tenant.query')).toBe(1);
    await current.tick(5);
    expect(calls.count('core.tenant.query')).toBe(2);
  });

  test('logs one line without an id for a failed purge, ends the purge only, and goes on at the next tick', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    const calls = interceptDuties(current.runtime.invoker);
    calls.refuse('tracks.purgeRemoved', 'forced.failure', { times: 1 });
    await current.tick(1);
    expect(warned(current)).toHaveLength(1);
    expect(warned(current)[0]?.fields).toMatchObject({ failed: ['forced.failure'], purges: 1 });
    const line = JSON.stringify(current.lines.filter((one) => /duties/.test(one.message)));
    for (const id of [personId, bystander, deviceIdOf(1), deviceIdOf(3)])
      expect(line).not.toContain(id);
    // The range deletions still ran, the erasure was not asked.
    expect(await counts(current)).toMatchObject({
      destructionsWaiting: 2,
      rangeDeletionsWaiting: 0,
    });
    expect(calls.count('core.eraseSubject')).toBe(0);
    await current.tick();
    expect(calls.count('core.eraseSubject')).toBe(1);
    expect(await counts(current)).toMatchObject({
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
  });

  test('ends a failed erasure alone: the other request is asked, and the next tick asks the failed one again', async () => {
    const current = await shadow();
    await seedWithImportedHour(current);
    await recordDeletions(current);
    await current.post(bodyOf(key, { ...erasePersonWire(7, bystander) }));
    const calls = interceptDuties(current.runtime.invoker);
    calls.refuse('core.eraseSubject', 'forced.failure', { times: 1 });
    await current.tick(1);
    expect(calls.count('core.eraseSubject')).toBe(2);
    expect(warned(current)[0]?.fields).toMatchObject({ failed: ['forced.failure'], asked: 2 });
    const accepted = () =>
      current.query(
        "select count(*) as n from trail.core__command_receipt where action = 'core.eraseSubject'",
      );
    expect(await accepted()).toEqual([{ n: 1 }]);
    await current.tick();
    expect(await accepted()).toEqual([{ n: 2 }]);
    expect(warned(current)).toHaveLength(1);
  });

  test('ends the pass of the tenant whose first read fails only: the next tenant still carries out its duties', async () => {
    const current = await shadow({ second: true });
    const calls = interceptDuties(current.runtime.invoker);
    const beta = await recordBetaDeletion(current);
    calls.refuse('tracks.mirrorDuties', 'forced.failure', {
      times: 1,
      tenant: renderTypeId('tnt', current.runtime.tenants.acme.id),
    });
    await current.tick(1);
    expect(warned(current)).toHaveLength(1);
    expect(calls.seen.filter((call) => call.action === 'tracks.purgeRemoved')).toHaveLength(1);
    expect(await beta.invoke('tracks.mirrorDuties', {})).toMatchObject({ destructionsWaiting: 0 });
  });
});
