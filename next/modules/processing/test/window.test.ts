import { afterEach, expect, test } from 'vitest';
import { journeyHours } from './support/journey.ts';
import { startProcessing } from './support/start-processing.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};
const other = { personId: ids.personId, deviceId: '5e1b7c33-2a4d-4f60-9c8e-1a2b3c4d5e6f' };

// Fifty minutes at home, then a walk east of fourteen minutes: hour 00 holds the stay and the first
// ten minutes of the walk, hour 01 the rest.
const journey = journeyHours('2026-12-01T00:00:00.000Z', [
  { minutes: 50, to: [0, 0] },
  { minutes: 14, to: [1176, 0] },
]);

/** A tenant with the person and devices of the tests. */
async function started() {
  const world = await startProcessing(stops);
  await world.call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  for (const deviceId of [ids.deviceId, other.deviceId])
    await world.call('devices.importDevice', { personId: ids.personId, deviceId, app: 'overland' });
  const dirty = (from: string, to: string, deviceId = ids.deviceId, kind = 'live') =>
    world.call('processing.markDirty', { deviceId, kind, rangeFrom: from, rangeTo: to });
  const send = (hours: typeof journey, deviceId = ids.deviceId) =>
    world.call('tracks.importHours', {
      personId: ids.personId,
      deviceId,
      hours: JSON.stringify(hours),
    });
  return { ...world, dirty, send };
}

test('an upload after a stop adds to the move, which keeps its id', async () => {
  const { call, dirty, send, segments } = await started();
  const [hour0, hour1] = journey;
  await send([hour0 as (typeof journey)[number]]);
  await dirty('2026-12-01T00:45:00.000Z', '2026-12-01T00:59:59.000Z');
  await call('processing.pass', { deviceId: ids.deviceId });
  const before = (await segments()).filter((segment) => segment.kind === 'move');
  expect(before).toHaveLength(1);

  await send([hour1 as (typeof journey)[number]]);
  await dirty('2026-12-01T01:00:00.000Z', '2026-12-01T01:03:59.000Z');
  await call('processing.pass', { deviceId: ids.deviceId });
  const after = await segments();
  expect(after.map((segment) => segment.kind)).toEqual(['stop', 'move']);
  const [move] = after.filter((segment) => segment.kind === 'move');
  expect(move?.id).toBe(before[0]?.id);
  expect(move?.pointCount).toBeGreaterThan(before[0]?.pointCount ?? Number.POSITIVE_INFINITY);
  expect(move?.endT).toBeGreaterThan(before[0]?.endT ?? Number.POSITIVE_INFINITY);
});

test('the same input gives the same rows and ids whatever the order of arrival and the number of passes', async () => {
  const day = (await Promise.all([started(), started()])) as [
    Awaited<ReturnType<typeof started>>,
    Awaited<ReturnType<typeof started>>,
  ];
  const [inOrder, backwards] = day;
  // One tenant gets the hours in order and one pass; the other the later hour first, the dirty
  // ranges in the opposite order and a pass after each.
  await inOrder.send(journey);
  await inOrder.dirty(
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T01:30:00.000Z',
    ids.deviceId,
    'backfill',
  );
  await inOrder.call('processing.pass', { deviceId: ids.deviceId });
  await backwards.send(journey.slice(1));
  await backwards.dirty('2026-12-01T01:00:00.000Z', '2026-12-01T01:03:59.000Z');
  await backwards.call('processing.pass', { deviceId: ids.deviceId });
  await backwards.send(journey.slice(0, 1));
  await backwards.dirty(
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T01:30:00.000Z',
    ids.deviceId,
    'repair',
  );
  await backwards.call('processing.pass', { deviceId: ids.deviceId });

  const contents = async (world: typeof inOrder) => ({
    hours: (await world.rows('processing.processedHour'))
      .map((row) => [row.hour, row.content])
      .sort(),
    days: (await world.rows('processing.segmentDay')).map((row) => [row.day, row.content]),
  });
  expect(await contents(backwards)).toEqual(await contents(inOrder));
});

test('a dirty row beyond the pass limit is kept and taken by the next pass', async () => {
  const { call, dirty, send, rows } = await started();
  await send(journey);
  await dirty('2026-12-01T00:00:00.000Z', '2026-12-01T00:10:00.000Z');
  await dirty('2026-12-01T01:00:00.000Z', '2026-12-01T01:10:00.000Z');
  const first = await call('processing.pass', { deviceId: ids.deviceId, limit: 1 });
  expect(first).toMatchObject({ dirtyRows: 1 });
  expect(await rows('processing.dirtyRange')).toHaveLength(1);
  const second = await call('processing.pass', { deviceId: ids.deviceId, limit: 1 });
  expect(second).toMatchObject({ dirtyRows: 1 });
  expect(await rows('processing.dirtyRange')).toEqual([]);
});

test('a live range is widened by half an hour on each side, other kinds are not', async () => {
  const { dirty, rows } = await started();
  await dirty('2026-12-01T05:00:00.000Z', '2026-12-01T05:10:00.000Z');
  await dirty('2026-12-01T09:00:00.000Z', '2026-12-01T09:10:00.000Z', ids.deviceId, 'repair');
  const ranges = (await rows('processing.dirtyRange'))
    .map((row) => [row.kind, String(row.rangeFrom), String(row.rangeTo)])
    .sort();
  expect(ranges).toEqual([
    ['live', '2026-12-01T04:30:00Z', '2026-12-01T05:40:00Z'],
    ['repair', '2026-12-01T09:00:00Z', '2026-12-01T09:10:00Z'],
  ]);
});

test('the timer of the device runs the pass', async () => {
  const world = await startProcessing(stops, { workers: true });
  await world.call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  await world.call('devices.importDevice', { ...ids, app: 'overland' });
  await world.call('tracks.importHours', { ...ids, hours: JSON.stringify(journey) });
  await world.call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'live',
    rangeFrom: '2026-12-01T00:45:00.000Z',
    rangeTo: '2026-12-01T00:59:59.000Z',
  });
  expect(await world.rows('processing.dirtyRange')).toHaveLength(1);
  // The timer is set three seconds on: before that it does not fire, after that it does.
  await world.runtime.advanceTo(world.runtime.clock.now().add({ seconds: 2 }));
  expect(await world.rows('processing.dirtyRange')).toHaveLength(1);
  await world.runtime.advanceTo(world.runtime.clock.now().add({ seconds: 2 }));
  expect(await world.rows('processing.dirtyRange')).toEqual([]);
  expect((await world.segments()).length).toBeGreaterThan(0);
});
