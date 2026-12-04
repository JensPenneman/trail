import { afterEach, expect, test } from 'vitest';
import { withRemoval } from './support/removal-probe.ts';
import { hourRows, ids, startDays, stored } from './support/start-days.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

test('a device of more hours than the framework nests levels loses every row, page after page', async () => {
  const world = await startDays(stops, { served: withRemoval });
  const { call, rows, runtime } = world;
  // 300 hours are 13 pages of 24: more than the 8 levels a chain that nests would get through.
  await call('tracks.importHours', {
    ...ids,
    hours: JSON.stringify(hourRows('2026-12-01T00:00:00Z', 300)),
  });
  await world.upload([stored('2026-12-02T10:00:00.000Z', 0)], '2026-12-02T10:00:10Z');
  await call('tracks.requeueDays', {});
  await runtime.drainJobs();
  await runtime.advanceTo(runtime.clock.now().add({ seconds: 11 }));
  await runtime.drainJobs();
  const entities = [
    'tracks.trackHour',
    'tracks.logEntry',
    'tracks.dayStat',
    'tracks.dayMark',
  ] as const;
  for (const entity of entities) expect((await rows(entity)).length).toBeGreaterThan(0);

  await call('removalprobe.remove', { deviceId: ids.deviceId });
  await runtime.drainJobs();
  for (const entity of entities) {
    expect((await rows(entity)).filter((row) => row.deviceId === ids.deviceId)).toEqual([]);
  }
});
