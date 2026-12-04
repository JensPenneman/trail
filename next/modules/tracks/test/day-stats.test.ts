import { trackDistance } from '@trail-next/pipeline/tracks/distance-accumulator';
import { afterEach, expect, test } from 'vitest';
import { hourRows, ids, startDays, stored } from './support/start-days.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

type World = Awaited<ReturnType<typeof startDays>>;
/** Lets the clock run until the device's refresh has certainly fired (it is set at most eleven seconds on). */
const settle = async ({ runtime }: World) => {
  await runtime.drainJobs();
  await runtime.advanceTo(runtime.clock.now().add({ seconds: 11 }));
  await runtime.drainJobs();
};
const refreshed = async (world: World) => {
  let left = 1;
  while (left > 0) {
    const answer = (await world.call('tracks.refreshDays', { deviceId: ids.deviceId })) as {
      marksLeft: number;
    };
    left = answer.marksLeft;
  }
};

// Two local days of Brussels (UTC+1 in winter), and one point either side of them.
const batch = [
  stored('2026-11-30T22:59:59.000Z', 0),
  stored('2026-11-30T23:00:00.000Z', 0),
  stored('2026-12-01T08:00:00.000Z', 500),
  stored('2026-12-01T08:10:00.000Z', 1000),
  stored('2026-12-01T08:20:00.000Z', 5000, 150),
  stored('2026-12-01T22:59:59.000Z', 1000),
  stored('2026-12-01T23:00:00.000Z', 1000),
];

test('a day counts every position of the local day and measures only the accurate ones', async () => {
  const world = await startDays(stops);
  await world.upload(batch, '2026-12-02T00:00:00Z');
  await settle(world);
  const days = await world.days();
  expect(days.map(({ date, points }) => [date, points])).toEqual([
    ['2026-11-30', 1],
    ['2026-12-01', 5],
    ['2026-12-02', 1],
  ]);
  const [, first, last] = days;
  expect(Temporal.Instant.from(first?.firstAt ?? '').toString()).toBe('2026-11-30T23:00:00Z');
  expect(Temporal.Instant.from(first?.lastAt ?? '').toString()).toBe('2026-12-01T22:59:59Z');
  expect(Temporal.Instant.from(last?.firstAt ?? '').toString()).toBe('2026-12-01T23:00:00Z');
  // The 150 m position counts as a point but not in the distance, which is rounded to a tenth.
  const accurate = batch.filter((_, index) => [1, 2, 3, 5].includes(index));
  const expected = trackDistance(
    accurate.map((position) => ({
      lat: position.lat,
      lon: position.lon,
      t: Date.parse(position.recordedAt) / 1000,
      accuracy: position.horizontalAccuracy,
    })),
  );
  expect(first?.distanceMeters).toBe(Math.round(expected * 10) / 10);
  expect(first?.distanceMeters).toBeGreaterThan(990);
  expect(first?.distanceMeters).toBeLessThan(1010);
});

test('the figures of a day are the same whatever the order and the size of the uploads', async () => {
  const once = await startDays(stops);
  await once.upload(batch, '2026-12-02T00:00:00Z');
  await settle(once);
  const reversed = await startDays(stops);
  const parts = [batch.slice(5), batch.slice(2, 5), batch.slice(0, 2)];
  for (const part of parts) await reversed.upload(part.toReversed(), '2026-12-02T00:00:00Z');
  await settle(reversed);
  // The same positions sent again change nothing.
  await reversed.upload(batch, '2026-12-02T00:00:10Z');
  await settle(reversed);
  expect(await reversed.days()).toEqual(await once.days());
  expect((await once.days()).length).toBe(3);
});

test('an upload marks its days at once and the refresh runs a second or more later, then takes the marks', async () => {
  const world = await startDays(stops);
  await world.upload(batch, '2026-12-02T00:00:00Z');
  expect(await world.rows('tracks.dayMark')).toHaveLength(3);
  const { runtime } = world;
  await runtime.advanceTo(runtime.clock.now().add({ milliseconds: 500 }));
  expect(await world.rows('tracks.dayStat')).toEqual([]);
  await settle(world);
  expect(await world.rows('tracks.dayStat')).toHaveLength(3);
  expect(await world.rows('tracks.dayMark')).toEqual([]);
});

test('uploads that never pause leave a day stale for a minute at most', async () => {
  const { runtime, upload, rows } = await startDays(stops);
  const start = runtime.clock.now();
  const at = (seconds: number) => start.add({ milliseconds: seconds * 1000 });
  // One upload in the last second of each ten-second slot: each moves the refresh on by a slot.
  for (let step = 0; step <= 6; step += 1) {
    const seconds = 9.5 + step * 10;
    await runtime.advanceTo(at(seconds));
    await upload([stored(at(seconds).toString(), step * 50)], at(seconds).toString());
    // The refresh is due at 69.5 s: until then every upload has moved it on.
    if (seconds < 69) expect(await rows('tracks.dayStat')).toEqual([]);
  }
  // The first upload not yet counted came at 9.5 s: a minute and a second on, the refresh has run.
  await runtime.advanceTo(at(70.5));
  await runtime.drainJobs();
  expect(await rows('tracks.dayStat')).toHaveLength(1);
});

test('a refresh takes the newest days first, a few to a unit, and arms itself while marks are left', async () => {
  const world = await startDays(stops);
  const fiveDays = ['01', '02', '03', '04', '05'].map((day) =>
    stored(`2026-12-${day}T12:00:00.000Z`, 0),
  );
  await world.upload(fiveDays, '2026-12-06T00:00:00Z');
  expect(await world.rows('tracks.dayMark')).toHaveLength(5);
  const first = await world.call('tracks.refreshDays', { deviceId: ids.deviceId });
  expect(first).toEqual({ days: 3, marksLeft: 2 });
  expect((await world.days()).map(({ date }) => date)).toEqual([
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
  ]);
  await settle(world);
  expect((await world.days()).map(({ date }) => date)).toHaveLength(5);
  expect(await world.rows('tracks.dayMark')).toEqual([]);
  expect(await world.call('tracks.refreshDays', { deviceId: ids.deviceId })).toEqual({
    days: 0,
    marksLeft: 0,
  });
});

test('requeueDays marks the days that have positions once, and a repeat changes nothing', async () => {
  const world = await startDays(stops);
  // Thirty hours: more than a page of the chain, and three local days of Brussels.
  await world.call('tracks.importHours', {
    ...ids,
    hours: JSON.stringify(hourRows('2026-12-01T05:00:00Z', 30)),
  });
  await world.call('tracks.requeueDays', {});
  await world.runtime.drainJobs();
  // The hours of 2026-12-01 05:00Z to 2026-12-02 10:00Z touch the local days the first and the second.
  expect((await world.rows('tracks.dayMark')).map((row) => String(row.date)).sort()).toEqual([
    '2026-12-01',
    '2026-12-02',
  ]);
  await world.call('tracks.requeueDays', {});
  await world.runtime.drainJobs();
  expect(await world.rows('tracks.dayMark')).toHaveLength(2);

  await refreshed(world);
  const done = await world.days();
  expect(done.map(({ date, points }) => [date, points])).toEqual([
    ['2026-12-01', 18],
    ['2026-12-02', 12],
  ]);
  for (let round = 0; round < 2; round += 1) {
    await world.call('tracks.requeueDays', {});
    await world.runtime.drainJobs();
    await refreshed(world);
    expect(await world.days()).toEqual(done);
  }
  expect(await world.rows('tracks.dayMark')).toEqual([]);
});

test('an upload that spans more than a month finds its days among the hour rows', async () => {
  const world = await startDays(stops);
  await world.upload(
    [stored('2026-01-05T12:00:00.000Z', 0), stored('2026-12-01T12:00:00.000Z', 0)],
    '2026-12-02T00:00:00Z',
  );
  // The reaction wrote no mark for the days between: the chain it started marked the two that have positions.
  await world.runtime.drainJobs();
  expect(await world.rows('tracks.dayMark')).toHaveLength(2);
  await settle(world);
  await refreshed(world);
  expect((await world.days()).map(({ date }) => date)).toEqual(['2026-01-05', '2026-12-01']);
});

test('the days of the clocks changing hold the positions of 23 and 25 hours', async () => {
  const world = await startDays(stops);
  // Brussels: 2026-03-29 starts at 03-28T23:00Z and ends at 03-29T22:00Z; 2026-10-25 runs 10-24T22:00Z to 10-25T23:00Z.
  await world.upload(
    [
      stored('2026-03-28T22:59:59.000Z', 0),
      stored('2026-03-28T23:00:00.000Z', 0),
      stored('2026-03-29T21:59:59.000Z', 0),
      stored('2026-03-29T22:00:00.000Z', 0),
      stored('2026-10-24T21:59:59.000Z', 0),
      stored('2026-10-24T22:00:00.000Z', 0),
      stored('2026-10-25T22:59:59.000Z', 0),
      stored('2026-10-25T23:00:00.000Z', 0),
    ],
    '2026-11-01T00:00:00Z',
  );
  await settle(world);
  await refreshed(world);
  expect((await world.days()).map(({ date, points }) => [date, points])).toEqual([
    ['2026-03-28', 1],
    ['2026-03-29', 2],
    ['2026-03-30', 1],
    ['2026-10-24', 1],
    ['2026-10-25', 2],
    ['2026-10-26', 1],
  ]);
});

test('an upload of a day that has a live mark writes no second mark', async () => {
  const world = await startDays(stops);
  await world.upload([stored('2026-12-01T12:00:00.000Z', 0)], '2026-12-02T00:00:00Z');
  await world.upload([stored('2026-12-01T13:00:00.000Z', 50)], '2026-12-02T00:00:05Z');
  expect(await world.rows('tracks.dayMark', true)).toHaveLength(1);
});
