import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { runMapExport } from '../ops/run-map-export.ts';
import { mapKit } from './support/map-kit.ts';
import { oldMapDatabase } from './support/old-map.ts';

const { started, directory, way, poi, tile, end, written, imported, keysOf } = mapKit();

describe('the map import', () => {
  test('takes a file in, and the same file again changes nothing and says so', async () => {
    const shadow = await started();
    const path = await written([
      tile(1, [way(1), way(2)], [poi('n1')]),
      tile(2),
      tile(3, []),
      end(3, 3, 1),
    ]);
    expect(await imported(shadow, ['--file', path])).toMatchObject({
      code: 0,
      printed: [{ imported: true, tile: 3, way: 3, poi: 1, created: 3, replaced: 0, unchanged: 0 }],
      opens: 1,
      stops: 1,
    });
    const before = [
      await shadow.rows('processing.mapTile'),
      await shadow.rows('processing.mapTileData'),
    ];
    expect(await imported(shadow, ['--file', path])).toMatchObject({
      code: 0,
      printed: [{ imported: true, created: 0, replaced: 0, unchanged: 3 }],
      stops: 1,
    });
    expect([
      await shadow.rows('processing.mapTile'),
      await shadow.rows('processing.mapTileData'),
    ]).toEqual(before);
    const [first] = (await shadow.rows('processing.mapTileData')).filter(
      (row) => row.key === '14/1/200',
    );
    expect(JSON.parse(String(first?.content))).toEqual({
      ways: [
        {
          id: 1,
          kind: 'residential',
          nodes: [10, 11],
          geometry: [
            [10, 20],
            [10.001, 20],
          ],
          name: null,
        },
        {
          id: 2,
          kind: 'residential',
          nodes: [20, 21],
          geometry: [
            [10, 20],
            [10.001, 20],
          ],
          name: null,
        },
      ],
      pois: [{ id: 'n1', kind: 'station', lat: 20.0005, lon: 10.0005, name: 'Central' }],
    });
  });

  test('a file with a tile changed replaces that tile only and leaves the others', async () => {
    const shadow = await started();
    await imported(shadow, ['--file', await written([tile(1), tile(2), end(2, 2)])]);
    const run = await imported(shadow, [
      '--file',
      await written([tile(1), tile(2, [way(9)]), end(2, 2)], true, 'next.jsonl'),
    ]);
    expect(run.printed).toMatchObject([{ created: 0, replaced: 1, unchanged: 1 }]);
  });

  test('goes to the tenant in calls of at most 25 tiles', async () => {
    const shadow = await started();
    const lines = Array.from({ length: 250 }, (_, at) => tile(at));
    const run = await imported(shadow, ['--file', await written([...lines, end(250, 250)])]);
    expect(run).toMatchObject({ code: 0, printed: [{ created: 250 }] });
    expect(run.calls).toEqual(Array.from({ length: 10 }, () => 'processing.importMapTiles'));
    expect(await keysOf(shadow)).toHaveLength(250);
  });

  test('a call holds about a mebibyte of tiles at most, so tiles of more than half of it go one to a call', async () => {
    const shadow = await started();
    const long = Array.from({ length: 10_000 }, (_, at) => [10 + at / 1e7, 20]);
    const nodes = long.map((_, at) => at + 1);
    const big = (x: number) =>
      tile(
        x,
        Array.from({ length: 5 }, (_, at) => way(x * 10 + at, { nodes, geometry: long })),
      );
    const path = await written([big(1), big(2), big(3), end(3, 15)]);
    const run = await imported(shadow, ['--file', path]);
    expect(run).toMatchObject({ code: 0, printed: [{ created: 3 }] });
    expect(run.calls).toHaveLength(3);
  });

  test('--check-only judges the file and starts no runtime', async () => {
    const path = await written([tile(1), end(1, 1)]);
    expect(await imported(undefined, ['--file', path, '--check-only'])).toMatchObject({
      code: 0,
      printed: [{ checkOnly: true, tile: 1, way: 1, poi: 0 }],
      opens: 0,
    });
  });

  test('a runtime that was started is stopped when a call fails, and the failure prints its code only', async () => {
    const shadow = await started();
    const path = await written([tile(1), end(1, 1)]);
    expect(await imported(shadow, ['--file', path], true)).toMatchObject({
      code: 1,
      printed: [{ code: 'failed' }],
      opens: 1,
      stops: 1,
    });
  });
});

describe('the whole way: map export of a made-up old database, then the import', () => {
  test('the tiles the old app maps onto arrive as they were read, and a second import changes nothing', async () => {
    const shadow = await started();
    const out = join(directory(), 'map.jsonl');
    const { source } = await oldMapDatabase();
    const printed: string[] = [];
    expect(
      await runMapExport(
        ['--out', out],
        (text) => printed.push(text),
        async () => source,
      ),
    ).toBe(0);
    expect(await imported(shadow, ['--file', out])).toMatchObject({
      code: 0,
      printed: [{ imported: true, tile: 2, way: 3, poi: 1, created: 2 }],
    });
    expect(await keysOf(shadow)).toEqual(['14/100/200', '14/101/200']);
    const [index] = (await shadow.rows('processing.mapTile')).filter(
      (row) => row.key === '14/100/200',
    );
    expect(index).toMatchObject({ wayCount: 2, poiCount: 1 });
    expect(await imported(shadow, ['--file', out])).toMatchObject({
      printed: [{ created: 0, replaced: 0, unchanged: 2 }],
    });
  });
});
