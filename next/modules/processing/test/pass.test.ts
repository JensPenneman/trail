import { afterEach, expect, test } from 'vitest';
import { madeUpHours } from './support/made-up-hours.ts';
import { seedDevice } from './support/seed-device.ts';
import { startProcessing } from './support/start-processing.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});
const started = () => startProcessing(stops);

const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};
const window = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-01T02:59:59.000Z' };
const hours = madeUpHours('2026-12-01T00:00:00.000Z', 3, 600);

test('a pass over a window of made-up hours writes its processed hours and segment days and takes the dirty row', async () => {
  const { call, rows } = await started();
  await seedDevice(call, ids, hours, window);
  const counts = await call('processing.pass', { deviceId: ids.deviceId });
  expect(counts).toMatchObject({ dirtyRows: 1, hoursRead: 3, points: 600, daysWritten: 1 });
  const stored = await rows('processing.processedHour');
  expect(stored.map((row) => row.hour).sort()).toEqual(hours.map(({ hour }) => hour));
  expect((await rows('processing.segmentDay')).map((row) => row.day)).toEqual(['2026-12-01']);
  expect(await rows('processing.dirtyRange')).toEqual([]);
});

test('two passes over one window give equal rows', async () => {
  const { call, rows } = await started();
  await seedDevice(call, ids, hours, window);
  await call('processing.pass', { deviceId: ids.deviceId });
  const first = [await rows('processing.processedHour'), await rows('processing.segmentDay')];
  await call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'repair',
    rangeFrom: window.from,
    rangeTo: window.to,
  });
  await call('processing.pass', { deviceId: ids.deviceId });
  const second = [await rows('processing.processedHour'), await rows('processing.segmentDay')];
  const contents = (lists: typeof first) =>
    lists.map((list) =>
      list
        .map((row) => [row.id, row.content])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    );
  expect(contents(second)).toEqual(contents(first));
});

test('a pass with no dirty row, or for a device that is not there, does nothing', async () => {
  const { call } = await started();
  const nothing = {
    dirtyRows: 0,
    hoursRead: 0,
    points: 0,
    hoursWritten: 0,
    daysWritten: 0,
    segments: 0,
  };
  expect(await call('processing.pass', { deviceId: ids.deviceId })).toEqual(nothing);
  await call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'live',
    rangeFrom: window.from,
    rangeTo: window.to,
  });
  expect(await call('processing.pass', { deviceId: ids.deviceId })).toEqual(nothing);
});

test('the made-up hours are the same for the same arguments and hold the count asked for', () => {
  const again = madeUpHours('2026-12-01T00:00:00.000Z', 3, 600);
  expect(again).toEqual(hours);
  const counts = hours.map(
    ({ content }) => (JSON.parse(content) as { positions: unknown[] }).positions.length,
  );
  expect(counts).toEqual([200, 200, 200]);
  expect(madeUpHours('2026-12-01T00:00:00.000Z', 36, 83_000).length).toBe(36);
});
