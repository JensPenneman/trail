import { createHash } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { journeyHours } from './support/journey.ts';
import { eastRoad, rowsOf, tilesOf } from './support/made-up-map.ts';
import { startProcessing } from './support/start-processing.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

// A stay of twenty minutes, a drive of twelve minutes along 15 km of invented motorway, a stay.
const journey = journeyHours('2026-12-01T00:00:00.000Z', [
  { minutes: 20, to: [0, 0] },
  { minutes: 12, to: [15_000, 0] },
  { minutes: 20, to: [15_000, 0] },
]);
const motorway = eastRoad(1, 'motorway', -1000, 16_000);
const tiles = tilesOf([motorway]);

async function started() {
  const world = await startProcessing(stops);
  await world.call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  await world.call('devices.importDevice', { ...ids, app: 'overland' });
  await world.call('tracks.importHours', { ...ids, hours: JSON.stringify(journey) });
  const importTiles = (rows: ReturnType<typeof rowsOf>) =>
    world.call('processing.importMapTiles', { rows: JSON.stringify(rows) });
  /** A pass over the whole journey; answers its move. */
  const pass = async () => {
    await world.call('processing.markDirty', {
      deviceId: ids.deviceId,
      kind: 'backfill',
      rangeFrom: '2026-12-01T00:00:00.000Z',
      rangeTo: '2026-12-01T03:00:00.000Z',
    });
    await world.call('processing.pass', { deviceId: ids.deviceId });
    const [move] = (await world.segments()).filter((segment) => segment.kind === 'move');
    return move as unknown as {
      modeInferred: string;
      confidence: number;
      features: { wayKinds: { motorway: number } | null; wayTotals: [number, number][] | null };
    };
  };
  return { ...world, importTiles, pass };
}

test('a tile is created once, left alone by the same build and replaced by another', async () => {
  const { importTiles, call, rows } = await started();
  const wanted = rowsOf(tiles, digest);
  expect(tiles.length).toBeGreaterThan(3);
  expect(await importTiles(wanted)).toEqual({
    created: wanted.length,
    replaced: 0,
    unchanged: 0,
  });
  const first = await rows('processing.mapTile');
  expect(await importTiles(wanted)).toEqual({
    created: 0,
    replaced: 0,
    unchanged: wanted.length,
  });
  expect(await rows('processing.mapTile')).toEqual(first);
  expect(await call('processing.status', {})).toMatchObject({ mapTiles: wanted.length });

  const [one] = rowsOf([{ key: wanted[0]?.key ?? '', ways: [] }], digest);
  expect(await importTiles(one === undefined ? [] : [one])).toEqual({
    created: 0,
    replaced: 1,
    unchanged: 0,
  });
  const data = await rows('processing.mapTileData');
  expect(data).toHaveLength(wanted.length);
  expect(data.find((row) => row.key === one?.key)?.content).toBe(one?.content);
  const [index] = (await rows('processing.mapTile')).filter((row) => row.key === one?.key);
  expect(index).toMatchObject({ build: one?.build, wayCount: 0 });
});

test('more than 500 tiles in a call, or a tile twice, is refused and writes nothing', async () => {
  const { importTiles, rows } = await started();
  const [tile] = rowsOf(tiles.slice(0, 1), digest);
  if (tile === undefined) throw new Error('no tile');
  await expect(importTiles([tile, tile])).rejects.toMatchObject({
    code: 'processing.bad_map_tiles',
  });
  const many = Array.from({ length: 501 }, (_, at) => ({ ...tile, key: `14/1/${at}` }));
  await expect(importTiles(many)).rejects.toMatchObject({ code: 'processing.bad_map_tiles' });
  expect(await rows('processing.mapTile')).toEqual([]);
});

test('a pass maps the drive onto its motorway once the tiles are in, a way held by many tiles counted once', async () => {
  const { importTiles, pass } = await started();
  const before = await pass();
  expect(before.features.wayKinds).toBeNull();

  await importTiles(rowsOf(tiles, digest));
  const after = await pass();
  expect(after.modeInferred).toBe('car');
  expect(after.features.wayKinds?.motorway).toBe(1);
  expect(after.features.wayTotals?.map(([way]) => way)).toEqual([1]);
  expect(after.confidence).toBeGreaterThan(before.confidence);
});

test('a move whose tiles are not all there is not mapped, as with no map data at all', async () => {
  const { importTiles, pass } = await started();
  await importTiles(rowsOf(tiles.slice(1), digest));
  expect((await pass()).features.wayKinds).toBeNull();
});
