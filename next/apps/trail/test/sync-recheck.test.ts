import { describe, expect, test } from 'vitest';
import { passOfTenant } from '../duties/pass-of-tenant.ts';
import type { Invoke } from '../ops/operator.ts';
import { deleteDeviceWire } from './support/deletion-message.ts';
import { observeLoads } from './support/observe-loads.ts';
import { answered, purgeAll } from './support/removal-kit.ts';
import type { Shadow } from './support/start-shadow.ts';
import { counted, deviceLine, directoryOf, personLine, syncInto } from './support/sync-kit.ts';
import { useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, personId } from './support/upload-message.ts';

const { seeded } = useSeededShadow();
const D = deviceIdOf(5);
const people = [personLine(personId)];
const withD = (snapshotAt: string) =>
  directoryOf(people, [deviceLine(deviceIdOf(1), personId), deviceLine(D, personId)], snapshotAt);

/** The program killed between its two units: the second look is refused as a killed process would never make it. */
const killedAfterUnitOne =
  (code = 'forced.stop', times = 1) =>
  (invoke: Invoke): Invoke => {
    let looks = 0;
    return async (action, input, options) => {
      if (action === 'tracks.recheckRemovals') looks += 1;
      if (action === 'tracks.recheckRemovals' && looks > 1 && looks <= 1 + times) {
        throw Object.assign(new Error('refused'), { code });
      }
      return invoke(action, input, options);
    };
  };

/** A sync that stopped after its first unit, then production deleting the device it created, and the pass's purge marking that removal done. */
async function stoppedWithDeviceDeleted(current: Shadow) {
  const stopped = await syncInto(current, withD('2026-11-30T11:30:00.000Z'), killedAfterUnitOne());
  expect(stopped).toEqual({ code: 1, printed: [{ code: 'forced.stop' }] });
  expect(await current.operator.invoke('tracks.seedStatus', {})).toMatchObject({
    sync: { pendingDevices: 1 },
  });
  await answered(current, deleteDeviceWire(1, D));
  await purgeAll(current);
  const [removal] = await current.rows('tracks.deviceRemoval');
  expect(removal?.purged).toBe(true);
}

const state = async (current: Shadow) => ({
  purged: (await current.rows('tracks.deviceRemoval')).map((row) => row.purged),
  live: (await current.rows('devices.device')).filter(
    (row) => row.id === D && row.archivedAt === undefined,
  ).length,
  pending: (await current.operator.invoke('tracks.seedStatus', {})).sync?.pendingDevices,
});

describe('the second look at the devices a sync created', () => {
  test('a sync stopped between its units leaves the ids in its row; unit 1 refuses while they are there; the next sync finishes them first: removal unpurged, device archived, list empty', async () => {
    const current = await seeded();
    await stoppedWithDeviceDeleted(current);
    await expect(
      current.operator.invoke('tracks.syncDirectory', {
        snapshotAt: Temporal.Instant.from('2026-11-30T11:35:00.000Z'),
        persons: [],
        devices: [],
      }),
    ).rejects.toMatchObject({ code: 'tracks.recheck_pending' });
    expect(await state(current)).toEqual({ purged: [true], live: 0, pending: 1 });
    const next = await syncInto(current, withD('2026-11-30T11:40:00.000Z'));
    expect(next.printed).toEqual([counted({ unchanged: 2, skippedRemoved: 1 })]);
    expect(await state(current)).toEqual({ purged: [false], live: 0, pending: 0 });
  });

  test('the next pass finishes the list before its duties: the unpurged removal is purged in the same pass', async () => {
    const current = await seeded();
    await stoppedWithDeviceDeleted(current);
    const summary = await passOfTenant(
      (action, input, options) => current.operator.invoke(action as never, input as never, options),
      { clock: { now: Temporal.Now.instant }, signal: new AbortController().signal },
    );
    expect(summary).toMatchObject({ rechecked: 1, purges: 1, failed: [] });
    expect(await state(current)).toEqual({ purged: [true], live: 0, pending: 0 });
  });

  test('a failure of the look at the list is kept and ends no other duty: the purge of a deletion still runs', async () => {
    const current = await seeded();
    await answered(current, deleteDeviceWire(1, deviceIdOf(1)));
    const summary = await passOfTenant(
      (action, input, options) =>
        action === 'tracks.recheckRemovals'
          ? Promise.reject(Object.assign(new Error('refused'), { code: 'forced.failure' }))
          : current.operator.invoke(action as never, input as never, options),
      { clock: { now: Temporal.Now.instant }, signal: new AbortController().signal },
    );
    expect(summary).toMatchObject({ rechecked: 0, purges: 1, failed: ['forced.failure'] });
    expect((await current.rows('tracks.deviceRemoval')).map((row) => row.purged)).toEqual([true]);
  });

  test('a version conflict in the second look is tried once more, a second leaves the list for the next run', async () => {
    const current = await seeded();
    const lines = withD('2026-11-30T11:30:00.000Z');
    expect((await syncInto(current, lines, killedAfterUnitOne('core.version_mismatch'))).code).toBe(
      0,
    );
    expect(await state(current)).toMatchObject({ pending: 0 });
    const twice = await syncInto(
      current,
      withD('2026-11-30T11:40:00.000Z').map((line) => line.replace(D, deviceIdOf(6))),
      killedAfterUnitOne('core.version_mismatch', 2),
    );
    expect(twice).toEqual({ code: 1, printed: [{ code: 'core.version_mismatch' }] });
    expect((await current.operator.invoke('tracks.seedStatus', {})).sync?.pendingDevices).toBe(1);
  });

  test('with nothing in the list the second look reads one row and writes nothing', async () => {
    const current = await seeded();
    await syncInto(current, withD('2026-11-30T11:30:00.000Z'));
    const unchanged = await current.watch();
    const seen = observeLoads(current.runtime.adapter);
    expect(await current.operator.invoke('tracks.recheckRemovals', {})).toEqual({ rechecked: 0 });
    expect(seen.filter((ref) => ref.startsWith('tracks.'))).toEqual(['tracks.syncState']);
    await unchanged();
  });
});
