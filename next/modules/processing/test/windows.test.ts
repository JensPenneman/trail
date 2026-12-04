import { afterEach, expect, test } from 'vitest';
import { segmentId } from '../src/lib/segment-id.ts';
import { deviceWorld, ids } from './support/device-world.ts';
import { journeyHours } from './support/journey.ts';
import { madeUpHours } from './support/made-up-hours.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

// Three and a half hours at home, then a walk of fourteen minutes: hours 00 to 03, 360 positions
// an hour (359 in the first, 265 in the last), a stop from the start to 03:30 and a move after it.
const journey = journeyHours('2026-12-01T00:00:00.000Z', [
  { minutes: 210, to: [0, 0] },
  { minutes: 14, to: [1176, 0] },
]);
const all = ['2026-12-01T00:00:00.000Z', '2026-12-01T03:59:59.000Z'] as const;

test('hours beyond 36 are queued again as the older part, and the passes meet', async () => {
  const world = await deviceWorld(stops);
  await world.send(madeUpHours('2026-12-01T00:00:00.000Z', 40, 800));
  await world.dirty('2026-12-01T00:00:00.000Z', '2026-12-02T15:59:59.000Z', 'backfill');
  expect(await world.pass()).toMatchObject({ dirtyRows: 1, hoursRead: 36 });
  expect(await world.waiting()).toEqual(['backfill 2026-12-01T00:00:00Z 2026-12-01T03:59:59Z']);
  expect(await world.pass()).toMatchObject({ dirtyRows: 1, hoursRead: 4 });
  expect(await world.waiting()).toEqual([]);
  expect((await world.rows('processing.processedHour')).length).toBe(40);
});

test('a window holds at most the points asked for, the older hours wait', async () => {
  const world = await deviceWorld(stops);
  await world.send(journey);
  await world.dirty(...all, 'backfill');
  // 265 + 360 = 625 fit in 800, the third hour would make 984.
  expect(await world.pass({ maxPoints: 800 })).toMatchObject({ hoursRead: 2, points: 625 });
  expect(await world.waiting()).toEqual(['backfill 2026-12-01T00:00:00Z 2026-12-01T01:59:59Z']);
  expect(await world.pass({ maxPoints: 800 })).toMatchObject({ hoursRead: 2, points: 719 });
  expect(await world.waiting()).toEqual([]);
  const kinds = (await world.segments()).map((segment) => segment.kind);
  expect(kinds).toEqual(['stop', 'stop', 'move']);
});

test('an hour of more points than the budget is taken alone', async () => {
  const world = await deviceWorld(stops);
  await world.send(journey);
  await world.dirty(...all, 'backfill');
  expect(await world.pass({ maxPoints: 1 })).toMatchObject({ hoursRead: 1, points: 265 });
  expect(await world.drain({ maxPoints: 1 })).toBe(3);
});

test('live work goes before repair and the backfill, which goes newest first', async () => {
  const world = await deviceWorld(stops);
  await world.send(journey);
  await world.dirty('2026-12-01T00:00:00.000Z', '2026-12-01T00:59:59.000Z', 'backfill');
  await world.dirty('2026-12-01T02:00:00.000Z', '2026-12-01T02:59:59.000Z', 'backfill');
  await world.dirty('2026-12-01T01:00:00.000Z', '2026-12-01T01:59:59.000Z', 'repair');
  await world.dirty('2026-12-01T03:00:00.000Z', '2026-12-01T03:20:00.000Z');
  const left = async () => (await world.waiting()).map((line) => line.split(' ')[0]);
  expect(await left()).toEqual(['backfill', 'backfill', 'live', 'repair']);
  await world.pass();
  expect(await left()).toEqual(['backfill', 'backfill', 'repair']);
  await world.pass();
  expect(await left()).toEqual(['backfill', 'backfill']);
  await world.pass();
  expect(await world.waiting()).toEqual(['backfill 2026-12-01T00:00:00Z 2026-12-01T00:59:59Z']);
  await world.pass();
  expect(await world.waiting()).toEqual([]);
});

test('ranges of one kind that touch are one pass, ranges far apart are two', async () => {
  const world = await deviceWorld(stops);
  await world.send(journey);
  await world.dirty('2026-12-01T00:00:00.000Z', '2026-12-01T00:10:00.000Z', 'repair');
  await world.dirty('2026-12-01T00:40:00.000Z', '2026-12-01T01:10:00.000Z', 'repair');
  await world.dirty('2026-12-01T03:00:00.000Z', '2026-12-01T03:10:00.000Z', 'repair');
  expect(await world.pass()).toMatchObject({ dirtyRows: 1 });
  expect(await world.pass()).toMatchObject({ dirtyRows: 2 });
  expect(await world.waiting()).toEqual([]);
});

test('a window grows to the whole stop under its edges and gives the rows it had', async () => {
  const world = await deviceWorld(stops);
  await world.send(journey);
  await world.dirty(...all, 'backfill');
  await world.pass();
  const before = [await world.stored(), await world.segments()];
  await world.dirty('2026-12-01T02:00:00.000Z', '2026-12-01T02:59:59.000Z', 'repair');
  // Hour 02 alone is 360 points; the stop that began at 00 and lasts to 03:30 takes in 00 to 03.
  expect(await world.pass()).toMatchObject({ dirtyRows: 1, hoursRead: 4, points: 1344 });
  expect([await world.stored(), await world.segments()]).toEqual(before);
});

test('a stop the window cannot take whole is cut at its edges, head and tail keep their own', async () => {
  const world = await deviceWorld(stops);
  await world.send(journey);
  await world.dirty(...all, 'backfill');
  await world.pass();
  const [whole] = (await world.segments()).filter((segment) => segment.kind === 'stop');
  if (whole === undefined) throw new Error('no stop');
  await world.dirty('2026-12-01T02:00:00.000Z', '2026-12-01T02:59:59.000Z', 'repair');
  // 360 points of the hour leave room for 40: neither side of the stop fits.
  expect(await world.pass({ maxPoints: 400 })).toMatchObject({ hoursRead: 1, points: 360 });
  const parts = (await world.segments()).filter((segment) => segment.kind === 'stop');
  expect(parts).toHaveLength(3);
  const [head, middle, tail] = parts as [
    (typeof parts)[number],
    (typeof parts)[number],
    (typeof parts)[number],
  ];
  const from = Date.parse('2026-12-01T02:00:00Z') / 1000;
  const to = Date.parse('2026-12-01T03:00:00Z') / 1000;
  expect(head).toMatchObject({ id: whole.id, startT: whole.startT, endT: from });
  expect(middle.startT).toBe(from);
  expect(middle.endT).toBeLessThanOrEqual(to);
  expect(tail).toMatchObject({ id: segmentId(ids.deviceId, to), startT: to, endT: whole.endT });
  expect(head.pointCount).toBeGreaterThan(0);
  expect(tail.pointCount).toBeGreaterThan(0);
  expect(head.pointCount + tail.pointCount).toBeLessThan(whole.pointCount);
});

test('the same dirty ranges give the same rows whatever order they were written in', async () => {
  const ranges: [string, string, string][] = [
    ['2026-12-01T00:00:00.000Z', '2026-12-01T01:59:59.000Z', 'backfill'],
    ['2026-12-01T02:00:00.000Z', '2026-12-01T03:59:59.000Z', 'backfill'],
    ['2026-12-01T01:00:00.000Z', '2026-12-01T01:59:59.000Z', 'repair'],
    ['2026-12-01T03:00:00.000Z', '2026-12-01T03:20:00.000Z', 'live'],
  ];
  const rows = [];
  for (const order of [ranges, [...ranges].reverse()]) {
    const world = await deviceWorld(stops);
    await world.send(journey);
    for (const range of order) await world.dirty(...range);
    await world.drain({ maxPoints: 800 });
    rows.push(await world.stored());
  }
  expect(rows[1]).toEqual(rows[0]);
});

test('a toggle set in a stay runs on through the parts of the stay to the move after it', async () => {
  const modes = [];
  for (const parts of [
    [all],
    [
      ['2026-12-01T00:00:00.000Z', '2026-12-01T01:59:59.000Z'],
      ['2026-12-01T02:00:00.000Z', '2026-12-01T03:59:59.000Z'],
    ],
  ]) {
    const world = await deviceWorld(stops);
    await world.send(journey);
    await world.call('processing.importModeOverrides', {
      personId: ids.personId,
      rows: JSON.stringify([
        {
          deviceId: ids.deviceId,
          kind: 'toggle',
          fromAt: '2026-12-01T00:10:00.000Z',
          toAt: null,
          mode: 'cycling',
          source: 'ui',
          createdAt: '2026-12-01T00:10:00.000Z',
          revokedAt: null,
        },
      ]),
    });
    // The stay is worked out in two parts, the older first.
    for (const [from, to] of parts) {
      await world.dirty(from as string, to as string, 'repair');
      await world.pass();
    }
    const found = await world.segments();
    modes.push(found.filter((segment) => segment.kind === 'move').map((move) => move.modeUser));
  }
  expect(modes[0]).toEqual(['cycling']);
  expect(modes[1]).toEqual(modes[0]);
});
