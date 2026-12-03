import { describe, expect, test } from 'vitest';
import { compareDay, position, seedHours } from './support/compare-kit.ts';
import { deleteDeviceWire, deleteRangeWire, erasePersonWire } from './support/deletion-message.ts';
import { useDutiesShadow } from './support/duties-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { clockStart, key } from './support/start-shadow.ts';
import { feature, upload } from './support/upload-kit.ts';
import { deviceIdOf, personId, uploadBody, uploadWire } from './support/upload-message.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const written = clockStart.toString({ fractionalSecondDigits: 3 });
const after = clockStart.add({ milliseconds: 1 }).toString({ fractionalSecondDigits: 3 });
const day = '2026-11-30';
const elsewhere = { '2026-11-29T10': { positions: [position('2026-11-29T10:00:00.000Z')] } };

/** Whether the shadow says anything was written at or after the time `since`, and after one millisecond more. */
async function aheadAt(shadow: Awaited<ReturnType<typeof started>>) {
  return [
    (await compareDay(shadow, 1, day, written)).ahead,
    (await compareDay(shadow, 1, day, after)).ahead,
  ];
}

describe('tracks.compareDay: ahead', () => {
  test('is false for a device-day nothing touched, at any time', async () => {
    const shadow = await started();
    await seedHours(shadow, { 1: elsewhere });
    expect(await aheadAt(shadow)).toEqual([false, false]);
  });

  test('is true for a loaded hour row written at or after `since` (the pinned time counts, a millisecond later does not)', async () => {
    const shadow = await started();
    await seedHours(shadow, {
      1: { '2026-11-30T10': { positions: [position('2026-11-30T10:00:00.000Z')] } },
    });
    expect(await aheadAt(shadow)).toEqual([true, false]);
  });

  test('is true for a range deletion of the device although the day holds no row', async () => {
    const shadow = await started();
    await seedHours(shadow, { 1: elsewhere });
    await shadow.post(
      bodyOf(key, deleteRangeWire(1, '2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z')),
    );
    expect(await aheadAt(shadow)).toEqual([true, false]);
  });

  test('is true for a removal of the device waiting beside the live device, and for an erasure request of its person', async () => {
    const removed = await started();
    await seedHours(removed, { 1: elsewhere }, false);
    // Recorded before the device is known, as when a sync creates it beside its removal.
    await removed.markSeeded();
    await removed.post(bodyOf(key, deleteDeviceWire(1, deviceIdOf(2))));
    await removed.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personId as never,
      app: 'overland' as never,
    });
    expect((await compareDay(removed, 2, day, written)).ahead).toBe(true);
    expect((await compareDay(removed, 2, day, after)).ahead).toBe(false);

    const erased = await started();
    await erased.markSeeded();
    await erased.post(bodyOf(key, erasePersonWire(1)));
    await erased.operator.invoke('people.importPerson', {
      personId: personId as never,
      timeZone: 'UTC',
    });
    await erased.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(1) as never,
      personId: personId as never,
      app: 'overland' as never,
    });
    expect(await aheadAt(erased)).toEqual([true, false]);
  });
});

describe('tracks.compareDay: ahead, with the clock moved', () => {
  const dutiesShadow = useDutiesShadow();

  test('reads the time an hour row was last updated, not only when it was created', async () => {
    const shadow = await dutiesShadow();
    await seedHours(shadow, {
      1: { '2026-11-30T10': { positions: [position('2026-11-30T10:00:00.000Z')] } },
    });
    shadow.advance(10);
    const since = shadow.clock
      .now()
      .subtract({ minutes: 5 })
      .toString({ fractionalSecondDigits: 3 });
    expect((await compareDay(shadow, 1, day, since)).ahead).toBe(false);
    const sentAt = shadow.clock
      .now()
      .subtract({ seconds: 60 })
      .toString({ fractionalSecondDigits: 3 });
    const wire = uploadWire(1, { payload: upload(feature('2026-11-30T10:30:00Z')) });
    expect((await shadow.post(uploadBody({ ...wire, sentAt }))).status).toBe(200);
    expect((await compareDay(shadow, 1, day, since)).ahead).toBe(true);
  });

  test('stays true at the time a range deletion was recorded after the pass has carried it out and freed the rows it emptied', async () => {
    const shadow = await dutiesShadow();
    await seedHours(shadow, {
      1: { '2026-11-30T10': { positions: [position('2026-11-30T10:00:00.000Z')] } },
    });
    await shadow.post(
      bodyOf(key, deleteRangeWire(1, '2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z')),
    );
    const recordedAt = shadow.clock.now().toString({ fractionalSecondDigits: 3 });
    await shadow.tick(1);
    // The pass emptied the hour row and freed it: only the deletion's own times show the change.
    expect((await compareDay(shadow, 1, day, recordedAt)).kinds.positions).toEqual({
      n: 0,
      sha: '',
    });
    expect((await compareDay(shadow, 1, day, recordedAt)).ahead).toBe(true);
    const later = shadow.clock
      .now()
      .add({ milliseconds: 1 })
      .toString({ fractionalSecondDigits: 3 });
    expect((await compareDay(shadow, 1, day, later)).ahead).toBe(false);
  });
});
