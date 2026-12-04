import { startProcessing } from './start-processing.ts';

export const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};

/** A tenant with the person and the device of the tests, and shorthands to feed and work it. */
export async function deviceWorld(
  stops: (() => Promise<void>)[],
  options: Parameters<typeof startProcessing>[1] = {},
) {
  const world = await startProcessing(stops, options);
  await world.call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  await world.call('devices.importDevice', { ...ids, app: 'overland' });
  const send = (hours: readonly { hour: string; content: string }[]) =>
    world.call('tracks.importHours', { ...ids, hours: JSON.stringify(hours) });
  const dirty = (from: string, to: string, kind = 'live') =>
    world.call('processing.markDirty', {
      deviceId: ids.deviceId,
      kind,
      rangeFrom: from,
      rangeTo: to,
    });
  const pass = (extra: object = {}) =>
    world.call('processing.pass', { deviceId: ids.deviceId, ...extra }) as Promise<{
      dirtyRows: number;
      hoursRead: number;
      points: number;
    }>;
  /** The kinds and ranges of the dirty rows that are left, oldest first. */
  const waiting = async () =>
    (await world.rows('processing.dirtyRange'))
      .map((row) => `${row.kind} ${row.rangeFrom} ${row.rangeTo}`)
      .sort();
  /** The processed hours and segment days as stored, by key. */
  const stored = async () => ({
    hours: (await world.rows('processing.processedHour'))
      .map((row) => [row.hour, row.content])
      .sort(),
    days: (await world.rows('processing.segmentDay')).map((row) => [row.day, row.content]).sort(),
  });
  /** Passes until no dirty row is left; answers how many ran. */
  const drain = async (extra: object = {}) => {
    let passes = 0;
    while ((await world.rows('processing.dirtyRange')).length > 0) {
      await pass(extra);
      passes += 1;
      if (passes > 200) throw new Error('the dirty rows did not run out');
    }
    return passes;
  };
  return { ...world, send, dirty, pass, waiting, stored, drain };
}
