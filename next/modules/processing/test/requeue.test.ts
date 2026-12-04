import { afterEach, expect, test } from 'vitest';
import { deviceWorld, ids } from './support/device-world.ts';
import { madeUpHours } from './support/made-up-hours.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

// Thirty hours over two days: more than one page of hour rows, two days.
const hours = madeUpHours('2026-12-01T00:00:00.000Z', 30, 900);
const other = '5e1b7c33-2a4d-4f60-9c8e-1a2b3c4d5e6f';

test('requeueAll queues every day with points once, leaves nothing unprocessed and is safe to repeat', async () => {
  const world = await deviceWorld(stops, { workers: true });
  await world.call('devices.importDevice', {
    personId: ids.personId,
    deviceId: other,
    app: 'overland',
  });
  await world.send(hours);
  await world.call('tracks.importHours', {
    personId: ids.personId,
    deviceId: other,
    hours: JSON.stringify(hours.slice(24)),
  });
  // Passes for both devices until no dirty row is left.
  const drainBoth = async () => {
    for (let round = 0; (await world.rows('processing.dirtyRange')).length > 0; round += 1) {
      if (round > 20) throw new Error('the dirty rows did not run out');
      for (const deviceId of [ids.deviceId, other])
        await world.call('processing.pass', { deviceId });
    }
  };
  const queue = async () => {
    await world.call('processing.requeueAll', {});
    await world.runtime.drainJobs();
  };
  await queue();
  // Two days for the first device and one for the other, each once; a second call adds none.
  expect(await world.rows('processing.dirtyRange')).toHaveLength(3);
  await queue();
  expect(await world.rows('processing.dirtyRange')).toHaveLength(3);

  await drainBoth();
  expect(await world.call('processing.status', {})).toMatchObject({ dirtyRanges: 0 });
  const done = await world.stored();
  expect(done.hours.map(([hour]) => hour)).toEqual(
    [...hours.map(({ hour }) => hour), ...hours.slice(24).map(({ hour }) => hour)].sort(),
  );
  expect(done.days.length).toBeGreaterThan(0);

  // After a pass everywhere, once more: the same work again changes no row.
  await queue();
  expect(await world.rows('processing.dirtyRange')).toHaveLength(3);
  await drainBoth();
  expect(await world.stored()).toEqual(done);
});

test('a device of more hours than the framework nests levels is requeued page after page', async () => {
  const world = await deviceWorld(stops, { workers: true });
  // 300 hours are 13 pages of 24: more than the 8 levels a chain that nests gets through.
  await world.send(madeUpHours('2026-12-01T00:00:00.000Z', 300, 300));
  await world.call('processing.requeueAll', {});
  await world.runtime.drainJobs();
  // 12 days and a half: 13 days, each queued once.
  expect(await world.rows('processing.dirtyRange')).toHaveLength(13);
});
