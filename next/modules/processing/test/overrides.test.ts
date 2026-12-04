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
const otherDevice = '5e1b7c33-2a4d-4f60-9c8e-1a2b3c4d5e6f';
const walk = journeyHours('2026-12-01T00:00:00.000Z', [
  { minutes: 50, to: [0, 0] },
  { minutes: 10, to: [840, 0] },
]);
const line = (over: object) => ({
  deviceId: ids.deviceId,
  kind: 'segment',
  fromAt: '2026-12-01T00:50:00.000Z',
  toAt: '2026-12-01T01:00:00.000Z',
  mode: 'cycling',
  source: 'ui',
  createdAt: '2026-12-01T02:00:00.000Z',
  revokedAt: null,
  ...over,
});

/** The move of the walk after a pass, with the corrections given imported first. */
async function moveWith(lines: object[]) {
  const world = await startProcessing(stops);
  await world.call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  for (const deviceId of [ids.deviceId, otherDevice])
    await world.call('devices.importDevice', { personId: ids.personId, deviceId, app: 'overland' });
  await world.call('tracks.importHours', { ...ids, hours: JSON.stringify(walk) });
  if (lines.length > 0)
    await world.call('processing.importModeOverrides', {
      personId: ids.personId,
      rows: JSON.stringify(lines),
    });
  await world.call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'repair',
    rangeFrom: '2026-12-01T00:00:00.000Z',
    rangeTo: '2026-12-01T01:00:00.000Z',
  });
  await world.call('processing.pass', { deviceId: ids.deviceId });
  const move = (await world.segments()).find((segment) => segment.kind === 'move');
  return { ...world, move };
}

test('without a correction the move has no mode of the owner', async () => {
  const { move } = await moveWith([]);
  expect(move).toMatchObject({ kind: 'move', modeInferred: 'walking', modeUser: null });
});

test('a correction of the owner sets the mode of the move it covers', async () => {
  const { move } = await moveWith([line({})]);
  expect(move).toMatchObject({ modeInferred: 'walking', modeUser: 'cycling' });
});

test('a revoked correction stays as a record and changes nothing; a later one wins', async () => {
  const { move, call } = await moveWith([
    line({ mode: 'car', revokedAt: '2026-12-01T03:00:00.000Z' }),
    line({ mode: 'cycling', createdAt: '2026-12-01T02:00:00.000Z' }),
    line({ mode: 'running', createdAt: '2026-12-01T02:30:00.000Z' }),
  ]);
  expect(move?.modeUser).toBe('running');
  expect(await call('processing.status', {})).toMatchObject({ modeOverrides: 3 });
});

test("another device's correction is not read for this device", async () => {
  const { move } = await moveWith([line({ deviceId: otherDevice })]);
  expect(move?.modeUser).toBeNull();
});

test('a correction of a mode that is not chosen, or of a device that is not there, is refused and writes nothing', async () => {
  const world = await startProcessing(stops);
  await world.call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  await world.call('devices.importDevice', { ...ids, app: 'overland' });
  for (const bad of [line({ mode: 'unknown' }), line({ deviceId: otherDevice })]) {
    await expect(
      world.call('processing.importModeOverrides', {
        personId: ids.personId,
        rows: JSON.stringify([line({}), bad]),
      }),
    ).rejects.toBeDefined();
  }
  expect(await world.call('processing.status', {})).toMatchObject({ modeOverrides: 0 });
});
