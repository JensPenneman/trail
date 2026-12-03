import { deviceTag } from '@trail-next/module-tracks/device-tag';
import { personTag } from '@trail-next/module-tracks/person-tag';
import { describe, expect, test } from 'vitest';
import { compareDay, position, seedHours } from './support/compare-kit.ts';
import { deleteDeviceWire } from './support/deletion-message.ts';
import { useDutiesShadow } from './support/duties-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { deviceIdOf, personId, sha256Of } from './support/upload-message.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const written = '2026-11-30T12:02:00.000Z';
const none = { n: 0, sha: '' };
const nothing = { positions: none, visits: none, trips: none, events: none };
const hour = { '2026-11-30T10': { positions: [position('2026-11-30T10:00:00.000Z')] } };

describe('tracks.compareDay: the state of the device', () => {
  test('is removed for a device production deleted (hidden, its rows waiting for the purge) and unknown for one never seen: no records shown for either', async () => {
    const shadow = await started();
    await seedHours(shadow, { 1: hour });
    expect((await compareDay(shadow, 1, '2026-11-30')).kinds.positions?.n).toBe(1);
    await shadow.post(bodyOf(key, deleteDeviceWire(1)));
    expect(await compareDay(shadow, 1, '2026-11-30', written)).toEqual({
      state: 'removed',
      ahead: true,
      kinds: nothing,
    });
    expect(await compareDay(shadow, 7, '2026-11-30', written)).toEqual({
      state: 'unknown',
      ahead: false,
      kinds: nothing,
    });
  });
});

describe('tracks.compareDevices', () => {
  const dutiesShadow = useDutiesShadow();

  test('does not flag a removal the purge has finished, beside a device a sync made afterwards', async () => {
    const shadow = await dutiesShadow();
    await seedHours(shadow, { 1: hour });
    await shadow.post(bodyOf(key, deleteDeviceWire(1, deviceIdOf(4))));
    await shadow.tick(1);
    await shadow.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(4) as never,
      personId: personId as never,
      app: 'overland' as never,
    });
    const { devices } = await shadow.operator.invoke('tracks.compareDevices', {});
    expect(devices.map(({ tag, removalWaiting }) => [tag, removalWaiting])).toEqual(
      [
        [deviceTag(deviceIdOf(1)), false],
        [deviceTag(deviceIdOf(4)), false],
      ].sort(([a], [b]) => Number(String(a) > String(b)) - Number(String(a) < String(b))),
    );
  });

  test('lists the live devices by their tags and flags the one whose removal still waits for the purge, never a device that is hidden', async () => {
    const shadow = await started();
    await seedHours(shadow, { 1: hour, 2: hour, 3: hour });
    // A removal that exists before its device does, as when a sync creates the device beside it.
    await shadow.post(bodyOf(key, deleteDeviceWire(1, deviceIdOf(4))));
    await shadow.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(4) as never,
      personId: personId as never,
      app: 'overland' as never,
    });
    await shadow.post(bodyOf(key, deleteDeviceWire(2, deviceIdOf(3))));
    const { devices } = await shadow.operator.invoke('tracks.compareDevices', {});
    const tag = (n: number) => deviceTag(deviceIdOf(n));
    expect(devices).toEqual(
      [
        { tag: tag(1), personTag: personTag(personId), removalWaiting: false },
        { tag: tag(2), personTag: personTag(personId), removalWaiting: false },
        { tag: tag(4), personTag: personTag(personId), removalWaiting: true },
      ].sort((a, b) => Number(a.tag > b.tag) - Number(a.tag < b.tag)),
    );
  });

  test('names a device by the first 8 hex digits of the SHA-256 of "trail-compare-device|" and its id', () => {
    expect(deviceTag(deviceIdOf(1))).toBe(
      sha256Of(`trail-compare-device|${deviceIdOf(1)}`).slice(0, 8),
    );
  });

  test('names a person by the first 8 hex digits of the SHA-256 of "trail-compare-person|" and its id, another tag than the device\'s', () => {
    expect(personTag(personId)).toBe(sha256Of(`trail-compare-person|${personId}`).slice(0, 8));
    expect(personTag(deviceIdOf(1))).not.toBe(deviceTag(deviceIdOf(1)));
  });

  test('answers 999 devices and fails loudly at 1,000 instead of cutting the list', async () => {
    const shadow = await started();
    await shadow.operator.invoke('people.importPerson', {
      personId: personId as never,
      timeZone: 'UTC',
    });
    const importDevice = (n: number) =>
      shadow.operator.invoke('devices.importDevice', {
        deviceId: `01900000-0000-7000-8000-${n.toString().padStart(12, '0')}` as never,
        personId: personId as never,
        app: 'overland' as never,
      });
    for (let n = 1; n < 1000; n += 1) await importDevice(n);
    const answer = (await shadow.operator.invoke('tracks.compareDevices', {})) as {
      devices: unknown[];
    };
    expect(answer.devices).toHaveLength(999);
    await importDevice(1000);
    await expect(shadow.operator.invoke('tracks.compareDevices', {})).rejects.toMatchObject({
      code: 'core.internal',
    });
  });
});
