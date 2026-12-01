import { describe, expect, test } from 'vitest';
import { contentOf } from './support/content-of.ts';
import { deleteDeviceWire, deleteRangeWire } from './support/deletion-message.ts';
import { failOnce } from './support/fail-once.ts';
import { mixedUpload, range } from './support/mixed-upload.ts';
import { answered, purgeAll } from './support/removal-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, personId, uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();

describe('delete_device', () => {
  test('hides the device at once, refuses its uploads, and the purge empties every row it had until nothing remains', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: mixedUpload })));
    await current.post(bodyOf(key, deleteRangeWire(2, range.from, range.to)));
    expect(await answered(current, deleteDeviceWire(3))).toBe('applied device_removed');
    expect(
      (await current.rows('devices.device')).map((row) => row.archivedAt === undefined),
    ).toEqual([false]);
    const unchanged = await current.watch();
    expect(await answered(current, uploadWire(4, { payload: mixedUpload }))).toBe(
      'refused device_removed',
    );
    await unchanged();
    expect(await purgeAll(current)).toBe(1);
    const hours = await current.rows('tracks.trackHour');
    expect(
      hours.every(
        (row) =>
          row.archivedAt !== undefined && row.content === '' && row.hour === `x${String(row.id)}`,
      ),
    ).toBe(true);
    const rejects = await current.rows('tracks.reject');
    const entries = await current.rows('tracks.logEntry');
    const deletions = await current.rows('tracks.rangeDeletion');
    expect(
      [...rejects, ...entries, ...deletions].every((row) => row.archivedAt !== undefined),
    ).toBe(true);
    expect(rejects.map((row) => ({ record: row.record, receivedAt: row.receivedAt }))).toEqual([
      { record: '', receivedAt: undefined },
    ]);
    expect(entries.map((row) => ({ counts: row.counts, receivedAt: row.receivedAt }))).toEqual([
      { counts: '', receivedAt: undefined },
    ]);
    expect(deletions.map((row) => ({ rangeFrom: row.rangeFrom, rangeTo: row.rangeTo }))).toEqual([
      { rangeFrom: '', rangeTo: '' },
    ]);
    expect(await current.rows('tracks.deviceRemoval')).toMatchObject([
      { id: deviceIdOf(1), purged: true },
    ]);
    const again = (await current.operator.invoke('tracks.purgeRemoved', {})) as {
      remaining: boolean;
    };
    expect(again.remaining).toBe(false);
  });

  test('is purged 24 hour rows a call, the last call marking the removal purged', async () => {
    const current = await seeded();
    const positions = Array.from({ length: 60 }, (_, h) =>
      feature(new Date(Date.UTC(2026, 10, 1, h)).toISOString()),
    );
    await current.post(uploadBody(uploadWire(1, { payload: upload(...positions) })));
    await answered(current, deleteDeviceWire(2));
    expect(await purgeAll(current)).toBe(3);
    const hours = await current.rows('tracks.trackHour');
    expect(hours).toHaveLength(60);
    expect(hours.every((row) => row.archivedAt !== undefined && row.content === '')).toBe(true);
    expect(new Set(hours.map((row) => row.hour)).size).toBe(60);
  });

  test('purged twice, again at once after a failed call, and beside an upload of another device ends as purged once', async () => {
    const current = await seeded();
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personId as never,
      app: 'overland',
    });
    const hours = Array.from({ length: 60 }, (_, h) =>
      feature(new Date(Date.UTC(2026, 10, 1, h)).toISOString()),
    );
    await current.post(uploadBody(uploadWire(1, { payload: upload(...hours) })));
    await current.post(
      uploadBody(
        uploadWire(2, {
          payload: upload(feature('2026-11-30T09:00:00Z')),
          deviceId: deviceIdOf(2),
        }),
      ),
    );
    await answered(current, deleteDeviceWire(3));
    failOnce(current.runtime.adapter, 'tracks.trackHour');
    await expect(current.operator.invoke('tracks.purgeRemoved', {})).rejects.toThrow();
    await current.operator.invoke('tracks.purgeRemoved', {});
    // An upload of the other device between two calls of the purge.
    await current.post(
      uploadBody(
        uploadWire(4, {
          payload: upload(feature('2026-11-30T09:30:00Z')),
          deviceId: deviceIdOf(2),
        }),
      ),
    );
    await purgeAll(current);
    const settled = await current.rows('tracks.trackHour');
    expect(
      (await current.operator.invoke('tracks.purgeRemoved', {})) as { remaining: boolean },
    ).toEqual({ remaining: false });
    expect(await current.rows('tracks.trackHour')).toEqual(settled);
    expect(settled.filter((row) => row.archivedAt !== undefined)).toHaveLength(60);
    expect(await contentOf(current)).toMatchObject({
      '2026-11-30T09': { positions: { length: 2 } },
    });
  });

  test('of a device the shadow does not know yet keeps its removal; a later delete of its range or of the device itself is applied as device_removed without a conflict', async () => {
    const current = await seeded();
    expect(await answered(current, deleteDeviceWire(1, deviceIdOf(9)))).toBe(
      'applied device_unknown',
    );
    expect(await current.rows('tracks.deviceRemoval')).toMatchObject([
      { id: deviceIdOf(9), purged: false },
    ]);
    expect(await answered(current, deleteRangeWire(2, range.from, range.to, deviceIdOf(9)))).toBe(
      'applied device_removed',
    );
    expect(await answered(current, deleteDeviceWire(3, deviceIdOf(9)))).toBe(
      'applied device_removed',
    );
    expect(await current.rows('tracks.deviceRemoval')).toHaveLength(1);
    expect(await current.rows('tracks.rangeDeletion')).toHaveLength(0);
  });

  test('purge hides a device a sync created beside its removal, and touches no device that has no removal', async () => {
    const current = await seeded();
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personId as never,
      app: 'overland',
    });
    await answered(current, deleteDeviceWire(1, deviceIdOf(9)));
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(9) as never,
      personId: personId as never,
      app: 'overland',
    });
    await purgeAll(current);
    const live = (await current.rows('devices.device')).filter(
      (row) => row.archivedAt === undefined,
    );
    expect(live.map((row) => row.id).sort()).toEqual([deviceIdOf(1), deviceIdOf(2)]);
    expect(await current.rows('tracks.deviceRemoval')).toMatchObject([
      { id: deviceIdOf(9), purged: true },
    ]);
  });
});
