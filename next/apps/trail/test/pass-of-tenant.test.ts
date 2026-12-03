import { describe, expect, test } from 'vitest';
import type { Call, CallOptions } from '../duties/call.ts';
import { passOfTenant } from '../duties/pass-of-tenant.ts';

const never = new AbortController().signal;
const minute = 60 * 1000;
const owing = { erasuresWaiting: 2, destructionsWaiting: 1, rangeDeletionsWaiting: 1 };
const nothing = { erasuresWaiting: 0, destructionsWaiting: 0, rangeDeletionsWaiting: 0 };
const people = [
  { personId: '01900000-0000-7000-8000-0000000000a1', commandId: 'command-a' },
  { personId: '01900000-0000-7000-8000-0000000000a2', commandId: 'command-b' },
];

type Answer = ((input: unknown, n: number) => unknown) | object;
/** A tenant that answers each action from the script (a function answers with its input and the number of the call, a thrown value refuses the call) and keeps what was asked. */
function scripted(script: Record<string, Answer>) {
  const asked: { action: string; input: unknown; options: CallOptions | undefined }[] = [];
  const call: Call = async (action, input, options) => {
    const n = asked.filter((one) => one.action === action).length;
    asked.push({ action, input, options });
    const answer: Answer | undefined = { 'tracks.recheckRemovals': { rechecked: 0 }, ...script }[
      action
    ];
    return typeof answer === 'function' ? answer(input, n) : answer;
  };
  return {
    call,
    asked,
    count: (action: string) => asked.filter((one) => one.action === action).length,
  };
}
const refused = (code: string) => () => {
  throw Object.assign(new Error('refused'), { code });
};
/** A clock that moves `ms` with every reading. */
const moving = (ms: number) => {
  let now = Temporal.Instant.from('2026-12-01T10:00:00Z');
  return { now: () => (now = now.add({ milliseconds: ms })) };
};
const calm = { clock: { now: () => Temporal.Instant.from('2026-12-01T10:00:00Z') }, signal: never };
const purging = (remaining: boolean) => ({ remaining });
const listing = { 'tracks.erasuresDue': { requests: people } };

describe('the pass of one tenant', () => {
  test('with nothing waiting looks at the sync list and reads once, and asks for nothing', async () => {
    const tenant = scripted({ 'tracks.mirrorDuties': nothing });
    expect(await passOfTenant(tenant.call, calm)).toEqual({
      rechecked: 0,
      owed: { erasures: 0, destructions: 0, rangeDeletions: 0 },
      purges: 0,
      scans: 0,
      asked: 0,
      failed: [],
    });
    expect(tenant.asked.map((one) => one.action)).toEqual([
      'tracks.recheckRemovals',
      'tracks.mirrorDuties',
    ]);
  });

  test('asks each erasure under its request own command id with the reason subjectRequest, once the purge has ended and no removal waits', async () => {
    const tenant = scripted({
      'tracks.mirrorDuties': (_input, n) =>
        n === 0 ? owing : { ...owing, destructionsWaiting: 0 },
      'tracks.purgeRemoved': (_input, n) => purging(n < 2),
      'tracks.applyRangeDeletions': {},
      ...listing,
    });
    const summary = await passOfTenant(tenant.call, calm);
    expect(summary).toMatchObject({ purges: 3, scans: 1, asked: 2, failed: [] });
    const erasures = tenant.asked.filter((one) => one.action === 'core.eraseSubject');
    expect(erasures.map((one) => one.input)).toEqual(
      people.map(({ personId }) => ({ subjectId: personId, reason: 'subjectRequest' })),
    );
    expect(erasures.map((one) => one.options)).toEqual(
      people.map(({ commandId }) => ({ commandId, prefer: 'async' })),
    );
  });

  test('asks no erasure while the purge has not ended (a time spent, a failure) or a removal still waits, and the next pass asks them', async () => {
    const stillWaiting = scripted({
      'tracks.mirrorDuties': owing,
      'tracks.purgeRemoved': purging(false),
      'tracks.applyRangeDeletions': {},
      ...listing,
    });
    const spent = scripted({
      'tracks.mirrorDuties': owing,
      'tracks.purgeRemoved': purging(true),
      ...listing,
    });
    const failing = scripted({
      'tracks.mirrorDuties': owing,
      'tracks.purgeRemoved': refused('forced.failure'),
      'tracks.applyRangeDeletions': {},
      ...listing,
    });
    const run = { clock: moving(minute), signal: never };
    expect(await passOfTenant(stillWaiting.call, calm)).toMatchObject({ asked: 0 });
    expect(await passOfTenant(spent.call, run)).toMatchObject({ asked: 0 });
    // Whatever the fresh count says, an unfinished purge asks nothing.
    const unfinished = scripted({
      'tracks.mirrorDuties': (_input, n) => (n === 0 ? owing : nothing),
      'tracks.purgeRemoved': purging(true),
      ...listing,
    });
    expect(await passOfTenant(unfinished.call, run)).toMatchObject({ asked: 0 });
    expect(await passOfTenant(failing.call, calm)).toMatchObject({
      asked: 0,
      failed: ['forced.failure'],
    });
    const next = scripted({
      'tracks.mirrorDuties': (_input, n) => (n === 0 ? owing : nothing),
      'tracks.purgeRemoved': purging(false),
      'tracks.applyRangeDeletions': {},
      ...listing,
    });
    expect(await passOfTenant(next.call, calm)).toMatchObject({ asked: 2 });
  });

  test('ends a failed erasure alone: the next request is still asked, and the failure code is kept', async () => {
    const tenant = scripted({
      'tracks.mirrorDuties': { ...owing, destructionsWaiting: 0, rangeDeletionsWaiting: 0 },
      'core.eraseSubject': (_input, n) => {
        if (n === 0) throw Object.assign(new Error('refused'), { code: 'forced.failure' });
        return {};
      },
      ...listing,
    });
    expect(await passOfTenant(tenant.call, calm)).toMatchObject({
      asked: 2,
      failed: ['forced.failure'],
    });
    expect(tenant.count('core.eraseSubject')).toBe(2);
  });

  test('follows the scan of a range deletion until no device is left, and ends a scan that gets nowhere', async () => {
    const device = { deviceId: 'device-a', through: 1 };
    const scan = scripted({
      'tracks.mirrorDuties': { ...nothing, rangeDeletionsWaiting: 1 },
      // A pick, two pages of a scan (the last answers none), a pick that finds nothing.
      'tracks.applyRangeDeletions': (_input, n) => {
        if (n === 0) return device;
        return n === 1 ? { ...device, after: 'row-24' } : {};
      },
    });
    expect(await passOfTenant(scan.call, calm)).toMatchObject({ scans: 4, failed: [] });
    const stuck = scripted({
      'tracks.mirrorDuties': { ...owing, destructionsWaiting: 0 },
      'tracks.applyRangeDeletions': (input, n) => (n === 0 ? device : input),
      ...listing,
    });
    // The scan answers as it was asked; the duty ends there, and the erasures are still asked.
    expect(await passOfTenant(stuck.call, calm)).toMatchObject({ scans: 2, asked: 2 });
  });

  test('ends a duty that has spent its three minutes, and goes on with the next', async () => {
    const tenant = scripted({
      'tracks.mirrorDuties': { ...nothing, destructionsWaiting: 1, rangeDeletionsWaiting: 1 },
      'tracks.purgeRemoved': purging(true),
      'tracks.applyRangeDeletions': {},
    });
    // Each reading of the clock is a minute: the purge's budget is gone after two calls.
    const summary = await passOfTenant(tenant.call, { clock: moving(minute), signal: never });
    expect(summary).toMatchObject({ purges: 2, scans: 1 });
  });

  test('ends between two calls once it is aborted, and a failure of the first read ends the pass with its code', async () => {
    const stopping = new AbortController();
    const tenant = scripted({
      'tracks.mirrorDuties': owing,
      'tracks.purgeRemoved': () => {
        stopping.abort();
        return purging(true);
      },
      ...listing,
    });
    expect(
      await passOfTenant(tenant.call, { clock: calm.clock, signal: stopping.signal }),
    ).toMatchObject({
      purges: 1,
      scans: 0,
      asked: 0,
    });
    const down = scripted({ 'tracks.mirrorDuties': refused('core.unavailable') });
    expect(await passOfTenant(down.call, calm)).toMatchObject({ failed: ['core.unavailable'] });
    expect(down.asked).toHaveLength(2);
  });
});
