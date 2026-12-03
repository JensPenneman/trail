import { describe, expect, test } from 'vitest';
import { deleteDeviceWire } from '../support/deletion-message.ts';
import { holdAfterFirstRead } from '../support/hold-units.ts';
import { answered, purgeAll } from '../support/removal-kit.ts';
import { deviceLine, directoryOf, personLine, syncInto } from '../support/sync-kit.ts';
import { deviceIdOf, personId } from '../support/upload-message.ts';
import { useRealShadow } from './real-shadow.ts';

const seeded = useRealShadow();
const D = deviceIdOf(5);
const lines = directoryOf([personLine(personId)], [deviceLine(D, personId)]);

/** The removal of D, whether it is purged, and whether D is still live. */
const standing = async (current: Awaited<ReturnType<typeof seeded>>) => ({
  purged: (await current.rows('tracks.deviceRemoval')).map((row) => row.purged),
  live: (await current.rows('devices.device')).filter(
    (row) => row.id === D && row.archivedAt === undefined,
  ).length,
});

describe('the sync against a deletion that races it, on a real server', () => {
  test('a removal recorded and purged between unit 1 load and its commit: after unit 2 the device is archived and the removal is not purged', async () => {
    const current = await seeded();
    const loaded = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    // Unit 1 is the first unit to read removals; it is held after that read.
    holdAfterFirstRead(current.runtime.adapter, 'tracks.deviceRemoval', async (n) => {
      if (n > 0) return;
      loaded.resolve();
      await release.promise;
    });
    const sync = syncInto(current, lines);
    await loaded.promise;
    await answered(current, deleteDeviceWire(1, D));
    await purgeAll(current);
    expect(await standing(current)).toEqual({ purged: [true], live: 0 });
    release.resolve();
    expect((await sync).code).toBe(0);
    expect(await standing(current)).toEqual({ purged: [false], live: 0 });
  });

  test('a purge that loaded the removal before unit 1 committed and marks it purged after unit 2 read it: the device is archived all the same', async () => {
    const current = await seeded();
    const loaded = Promise.withResolvers<void>();
    const syncHeld = Promise.withResolvers<void>();
    const purging = Promise.withResolvers<void>();
    const purgeHeld = Promise.withResolvers<void>();
    // Units that read removals, in the order they start: unit 1 (held), the deletion's, the purge (held), unit 2.
    holdAfterFirstRead(current.runtime.adapter, 'tracks.deviceRemoval', async (n) => {
      if (n === 0) {
        loaded.resolve();
        await syncHeld.promise;
      }
      if (n === 2) {
        purging.resolve();
        await purgeHeld.promise;
      }
    });
    const sync = syncInto(current, lines);
    await loaded.promise;
    await answered(current, deleteDeviceWire(1, D));
    const purge = current.operator.invoke('tracks.purgeRemoved', {});
    await purging.promise;
    syncHeld.resolve();
    expect((await sync).code).toBe(0);
    // unit 2 has run: it found the removal not purged and hid the device
    expect(await standing(current)).toEqual({ purged: [false], live: 0 });
    purgeHeld.resolve();
    await purge;
    expect(await standing(current)).toEqual({ purged: [true], live: 0 });
  });
});
