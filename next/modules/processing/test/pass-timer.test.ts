import { afterEach, expect, test } from 'vitest';
import { deviceWorld } from './support/device-world.ts';
import { madeUpHours } from './support/made-up-hours.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

test('uploads that never pause leave the dirty ranges of a device a minute at most', async () => {
  const world = await deviceWorld(stops, { workers: true });
  const { runtime } = world;
  await world.send(madeUpHours('2026-12-01T00:00:00.000Z', 2, 100));
  const start = runtime.clock.now();
  const at = (seconds: number) => start.add({ milliseconds: seconds * 1000 });
  const upload = () => world.dirty('2026-12-01T00:00:00.000Z', '2026-12-01T00:10:00.000Z');
  const waiting = async () => (await world.rows('processing.dirtyRange')).length;
  // A first upload and the pass it armed three seconds on: the last pass is then 3 seconds old.
  await upload();
  await runtime.advanceTo(at(4));
  expect(await waiting()).toBe(0);
  // Over half a minute on, an upload every two seconds, each moving the pass on by three seconds.
  for (let seconds = 40; seconds <= 98; seconds += 2) {
    await runtime.advanceTo(at(seconds));
    await upload();
  }
  // The first of them came at 40 s: until 100 s every upload has moved the pass on.
  await runtime.advanceTo(at(99.5));
  expect(await waiting()).toBe(30);
  await runtime.advanceTo(at(100.5));
  await runtime.drainJobs();
  expect(await waiting()).toBe(0);
});
