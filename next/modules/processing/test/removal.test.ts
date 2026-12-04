import { afterEach, expect, test } from 'vitest';
import { journeyHours } from './support/journey.ts';
import { madeUpHours } from './support/made-up-hours.ts';
import { withRemoval } from './support/removal-probe.ts';
import { seedDevice } from './support/seed-device.ts';
import { startProcessing } from './support/start-processing.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};
const kept = '5e1b7c33-2a4d-4f60-9c8e-1a2b3c4d5e6f';
const walk = journeyHours('2026-12-01T00:00:00.000Z', [
  { minutes: 50, to: [0, 0] },
  { minutes: 10, to: [840, 0] },
]);

test('a deleted device takes its processed rows, corrections and state with it, and a device kept keeps its own', async () => {
  const world = await startProcessing(stops, { workers: true, served: withRemoval });
  const { call, rows, runtime } = world;
  await call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  for (const deviceId of [ids.deviceId, kept]) {
    await call('devices.importDevice', { personId: ids.personId, deviceId, app: 'overland' });
    await call('tracks.importHours', {
      personId: ids.personId,
      deviceId,
      hours: JSON.stringify(walk),
    });
    await call('processing.importModeOverrides', {
      personId: ids.personId,
      rows: JSON.stringify([
        {
          deviceId,
          kind: 'segment',
          fromAt: '2026-12-01T00:50:00.000Z',
          toAt: '2026-12-01T01:00:00.000Z',
          mode: 'cycling',
          source: 'ui',
          createdAt: '2026-12-01T02:00:00.000Z',
          revokedAt: null,
        },
      ]),
    });
    await call('processing.markDirty', {
      deviceId,
      kind: 'repair',
      rangeFrom: '2026-12-01T00:00:00.000Z',
      rangeTo: '2026-12-01T01:00:00.000Z',
    });
    await call('processing.pass', { deviceId });
    // One more dirty range left standing for the device.
    await call('processing.markDirty', {
      deviceId,
      kind: 'repair',
      rangeFrom: '2026-12-01T00:00:00.000Z',
      rangeTo: '2026-12-01T00:10:00.000Z',
    });
  }
  const before = await call('processing.status', {});
  expect(before).toMatchObject({ modeOverrides: 2, dirtyRanges: 2 });

  await call('removalprobe.remove', { deviceId: ids.deviceId });
  await runtime.drainJobs();

  const gone = (
    await Promise.all(
      (
        [
          'processing.processedHour',
          'processing.segmentDay',
          'processing.dirtyRange',
          'processing.modeOverride',
          'processing.processingState',
        ] as const
      ).map(async (entity) =>
        (
          await rows(entity)
        ).filter((row) => row.deviceId === ids.deviceId || row.id === ids.deviceId),
      ),
    )
  ).flat();
  expect(gone).toEqual([]);
  const after = await call('processing.status', {});
  expect(after).toMatchObject({ modeOverrides: 1, dirtyRanges: 1 });
  expect((await rows('processing.processedHour')).every((row) => row.deviceId === kept)).toBe(true);
  expect((await rows('processing.processedHour')).length).toBeGreaterThan(0);
  expect((await rows('processing.processingState')).map((row) => row.id)).toEqual([kept]);
});

test('more rows than a page are removed page after page until none is left', async () => {
  const { call, rows, runtime } = await startProcessing(stops, {
    workers: true,
    served: withRemoval,
  });
  await seedDevice(call, ids, madeUpHours('2026-12-01T00:00:00.000Z', 30, 1200), {
    from: '2026-12-01T00:00:00.000Z',
    to: '2026-12-02T05:59:59.000Z',
  });
  await call('processing.pass', { deviceId: ids.deviceId });
  expect((await rows('processing.processedHour')).length).toBeGreaterThan(24);
  await call('removalprobe.remove', { deviceId: ids.deviceId });
  await runtime.drainJobs();
  expect(await rows('processing.processedHour')).toEqual([]);
  expect(await rows('processing.segmentDay')).toEqual([]);
});

test('a device of more hours than the framework nests levels loses its processed rows too', async () => {
  const { call, rows, runtime } = await startProcessing(stops, {
    workers: true,
    served: withRemoval,
  });
  // 300 processed hours are 13 pages of 24: more than the 8 levels a chain that nests gets through.
  await seedDevice(call, ids, madeUpHours('2026-12-01T00:00:00.000Z', 300, 300), {
    from: '2026-12-01T00:00:00.000Z',
    to: '2026-12-13T11:59:59.000Z',
  });
  for (let round = 0; (await rows('processing.dirtyRange')).length > 0; round += 1) {
    if (round > 40) throw new Error('the dirty rows did not run out');
    await call('processing.pass', { deviceId: ids.deviceId });
  }
  expect((await rows('processing.processedHour')).length).toBeGreaterThan(192);
  await call('removalprobe.remove', { deviceId: ids.deviceId });
  await runtime.drainJobs();
  expect(await rows('processing.processedHour')).toEqual([]);
  expect(await rows('processing.segmentDay')).toEqual([]);
  expect(await rows('processing.processingState')).toEqual([]);
});
