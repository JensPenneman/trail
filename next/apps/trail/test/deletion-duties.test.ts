import { pageSize } from '@trail-next/module-tracks/page-size';
import { describe, expect, test } from 'vitest';
import { contentOf } from './support/content-of.ts';
import { deleteDeviceWire, deleteRangeWire, erasePersonWire } from './support/deletion-message.ts';
import { mixedUpload, range } from './support/mixed-upload.ts';
import { answered, purgeAll } from './support/removal-kit.ts';
import { runPass } from './support/run-pass.ts';
import { clockStart } from './support/start-shadow.ts';
import { useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, personId, uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();
const strangerId = '01900000-0000-7000-8000-0000000000f1';
// Persons between the test person (the first id) and the last one in the order of ids, none of them known to the shadow.
const lastPersonId = '01900000-0000-7000-8000-ffffffffffff';
const strangerOf = (index: number) =>
  `01900000-0000-7000-8000-${(0x500000000000 + index).toString(16)}`;

describe('erase_person', () => {
  test('of an unknown person keeps a request, a second one under a new outbox id answers erasure_recorded, and one request stays', async () => {
    const current = await seeded();
    expect(await answered(current, erasePersonWire(1, strangerId))).toBe('applied person_unknown');
    expect(await answered(current, erasePersonWire(2, strangerId))).toBe(
      'applied erasure_recorded',
    );
    expect(await current.rows('tracks.erasureRequest')).toHaveLength(1);
    expect(await current.rows('tracks.deviceRemoval')).toHaveLength(0);
  });

  test('of a known person hides every device of theirs at once and keeps a request with a command id of its own', async () => {
    const current = await seeded();
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personId as never,
      app: 'owntracks',
    });
    expect(await answered(current, erasePersonWire(1))).toBe('applied erasure_recorded');
    expect(
      (await current.rows('devices.device')).every((row) => row.archivedAt !== undefined),
    ).toBe(true);
    expect((await current.rows('tracks.deviceRemoval')).map((row) => row.id).sort()).toEqual([
      deviceIdOf(1),
      deviceIdOf(2),
    ]);
    const [request] = await current.rows('tracks.erasureRequest');
    expect(request).toMatchObject({
      id: personId,
      outboxId: '0194c6e0-7a3b-7c1d-8e2f-000000000001',
    });
    expect(String(request?.commandId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(await answered(current, erasePersonWire(2))).toBe('applied erasure_recorded');
    expect(await current.rows('tracks.erasureRequest')).toHaveLength(1);
  });
});

describe('mirrorDuties', () => {
  test('counts what waits per duty and since when, and everything is zero once the duties are done', async () => {
    const current = await seeded();
    const duties = async () => current.operator.invoke('tracks.mirrorDuties', {});
    expect(await duties()).toEqual({
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    await current.post(uploadBody(uploadWire(1, { payload: mixedUpload })));
    await answered(current, deleteRangeWire(2, range.from, range.to));
    expect(await duties()).toEqual({
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 1,
      rangeDeletionsOldestAt: clockStart,
    });
    // A minute later a second deletion waits too: the oldest is still the first.
    await current.runtime.advanceTo(clockStart.add({ minutes: 1 }));
    await answered(current, deleteRangeWire(3, range.to, '2026-11-30T11:00:00.000Z'));
    expect(await duties()).toEqual({
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 2,
      rangeDeletionsOldestAt: clockStart,
    });
    await runPass(current.operator);
    expect(await duties()).toEqual({
      erasuresWaiting: 0,
      destructionsWaiting: 0,
      rangeDeletionsWaiting: 0,
    });
    await answered(current, deleteDeviceWire(4));
    await answered(current, erasePersonWire(5));
    expect(await duties()).toEqual({
      erasuresWaiting: 1,
      erasuresOldestAt: clockStart.add({ minutes: 1 }),
      destructionsWaiting: 1,
      destructionsOldestAt: clockStart.add({ minutes: 1 }),
      rangeDeletionsWaiting: 0,
    });
    await purgeAll(current);
    expect(await duties()).toMatchObject({ destructionsWaiting: 0, rangeDeletionsWaiting: 0 });
    expect(await contentOf(current)).toEqual({});
  });

  test('counts two waiting of each kind, the oldest of each, and the requests beyond one page of them', async () => {
    const current = await seeded();
    const duties = async () => current.operator.invoke('tracks.mirrorDuties', {});
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personId as never,
      app: 'overland',
    });
    await current.operator.invoke('people.importPerson', {
      personId: lastPersonId as never,
      timeZone: 'UTC',
    });
    await answered(current, deleteRangeWire(1, range.from, range.to));
    await current.runtime.advanceTo(clockStart.add({ seconds: 30 }));
    await answered(current, deleteRangeWire(2, range.to, '2026-11-30T11:00:00.000Z'));
    await current.runtime.advanceTo(clockStart.add({ seconds: 60 }));
    await answered(current, deleteDeviceWire(3, deviceIdOf(1)));
    await current.runtime.advanceTo(clockStart.add({ seconds: 90 }));
    await answered(current, deleteDeviceWire(4, deviceIdOf(2)));
    // One more request than a page holds: the first person's is the first of the first page, the
    // last person's is alone on the second; the ones between them are persons the shadow does not know.
    for (let index = 0; index < pageSize - 1; index += 1) {
      await answered(current, erasePersonWire(5 + index, strangerOf(index)));
    }
    await current.runtime.advanceTo(clockStart.add({ seconds: 120 }));
    await answered(current, erasePersonWire(2000));
    await current.runtime.advanceTo(clockStart.add({ seconds: 150 }));
    await answered(current, erasePersonWire(2001, lastPersonId));
    expect(await current.rows('tracks.erasureRequest')).toHaveLength(pageSize + 1);
    expect(await duties()).toEqual({
      erasuresWaiting: 2,
      erasuresOldestAt: clockStart.add({ seconds: 120 }),
      destructionsWaiting: 2,
      destructionsOldestAt: clockStart.add({ seconds: 60 }),
      rangeDeletionsWaiting: 2,
      rangeDeletionsOldestAt: clockStart,
    });
  });
});
