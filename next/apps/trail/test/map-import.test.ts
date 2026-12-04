import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { sidecarOf, sidecarText } from '../ops/checksum.ts';
import { runMapExport } from '../ops/run-map-export.ts';
import { runMapImport } from '../ops/run-map-import.ts';
import { oldMapDatabase } from './support/old-map.ts';
import { useShadow } from './support/use-shadow.ts';

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-map-import-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const started = useShadow();

type Shadow = Awaited<ReturnType<typeof started>>;

const way = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'residential',
  nodes: [id * 10, id * 10 + 1],
  geometry: [
    [10.0, 20.0],
    [10.001, 20.0],
  ],
  name: null,
  service: null,
  ...extra,
});
const poi = (id: string) => ({ id, kind: 'station', lat: 20.0005, lon: 10.0005, name: 'Central' });
const tile = (x: number, ways: unknown[] = [way(x)], pois: unknown[] = []) =>
  JSON.stringify({ line: 'tile', key: `14/${x}/200`, ways, pois });
const end = (tiles: number, ways: number, pois = 0) =>
  JSON.stringify({ line: 'end', counts: { tile: tiles, way: ways, poi: pois } });

/** Writes a map file of `lines` (with the sidecar of its digest unless `sidecar` is false) and answers its path. */
async function written(lines: readonly string[], sidecar = true, name = 'map.jsonl') {
  const path = join(directory, name);
  const text = lines.map((line) => `${line}\n`).join('');
  await writeFile(path, text);
  if (sidecar) {
    await writeFile(
      sidecarOf(path),
      sidecarText(createHash('sha256').update(text).digest('hex'), name),
    );
  }
  return path;
}

/** Runs the import program against the shadow; answers its code, what it printed, the calls it made and how often its runtime was stopped. */
async function imported(shadow: Shadow | undefined, argv: readonly string[], failCalls = false) {
  const printed: Record<string, unknown>[] = [];
  const seen = { calls: [] as string[], stops: 0, opens: 0 };
  const code = await runMapImport(
    argv,
    (text) => printed.push(JSON.parse(text) as Record<string, unknown>),
    {},
    {
      open: async () => {
        seen.opens += 1;
        if (shadow === undefined) throw new Error('This run starts no runtime.');
        return {
          invoke: (action, input) => {
            seen.calls.push(action);
            if (failCalls) throw new Error('made up');
            return shadow.operator.invoke(action as never, input as never);
          },
          stop: async () => {
            seen.stops += 1;
          },
        };
      },
    },
  );
  return { code, printed, ...seen };
}

const keysOf = async (shadow: Shadow) =>
  (await shadow.rows('processing.mapTile')).map((row) => row.key).sort();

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

describe('what it refuses, with nothing written', () => {
  const refused = async (shadow: Shadow, path: string, code: string, line?: number) => {
    const run = await imported(shadow, ['--file', path]);
    expect(run).toMatchObject({ code: 1, printed: [{ code }] });
    if (line !== undefined) expect(run.printed[0]).toMatchObject({ line });
    expect(await keysOf(shadow)).toEqual([]);
    return run;
  };

  test('no file named, no checksum beside it, a changed byte', async () => {
    const shadow = await started();
    expect((await imported(shadow, [])).printed).toEqual([{ code: 'no_file' }]);
    await refused(shadow, await written([tile(1), end(1, 1)], false), 'no_checksum');
    const path = await written([tile(1), end(1, 1)]);
    const text = await readFile(path, 'utf8');
    await writeFile(path, text.replace('residential', 'residentiaL'));
    await refused(shadow, path, 'checksum_differs');
  });

  test('a bad line late in the file, though the tiles before it are good', async () => {
    const shadow = await started();
    await refused(
      shadow,
      await written([tile(1), tile(2), '{not json', end(2, 2)]),
      'malformed',
      3,
    );
  });

  test('a file with no closing line, a line after it, a tile twice or counts that differ', async () => {
    const shadow = await started();
    await refused(shadow, await written([tile(1)]), 'no_end');
    await refused(
      shadow,
      await written([tile(1), end(1, 1), tile(2)], true, 'a.jsonl'),
      'out_of_order',
      3,
    );
    await refused(
      shadow,
      await written([tile(1), tile(1), end(2, 2)], true, 'b.jsonl'),
      'bad_form',
      2,
    );
    await refused(shadow, await written([tile(1), end(1, 2)], true, 'c.jsonl'), 'count_differs', 2);
  });

  const lon = (value: number) => ({
    geometry: [
      [value, 20],
      [10, 20],
    ],
  });
  /** The same judgement without a runtime: what refuses here is refused before the first write. */
  const judged = async (line: string, code: string) => {
    const run = await imported(undefined, [
      '--file',
      await written([line, end(0, 0)]),
      '--check-only',
    ]);
    expect(run).toMatchObject({ code: 1, printed: [{ code, line: 1 }], opens: 0 });
  };
  test.each([
    ['a member more', tile(1, [way(1, { colour: 'red' })])],
    ['a kind that is no way kind', tile(1, [way(1, { kind: 'bridleway' })])],
    ['a longitude beyond the globe', tile(1, [way(1, lon(181))])],
    ['nodes and geometry of other lengths', tile(1, [way(1, { nodes: [1, 2, 3] })])],
    ['a negative node', tile(1, [way(1, { nodes: [-1, 2] })])],
    ['a way of one node', tile(1, [way(1, { nodes: [1], geometry: [[10, 20]] })])],
    ['a name too long', tile(1, [way(1, { name: 'x'.repeat(501) })])],
    ['a stop of another kind', tile(1, [], [{ ...poi('n1'), kind: 'castle' }])],
    ['a stop id that is no element id', tile(1, [], [poi('x1')])],
    ['a stop on no latitude', tile(1, [], [{ ...poi('n1'), lat: 91 }])],
    [
      'too many stops',
      tile(
        1,
        [],
        Array.from({ length: 20_001 }, (_, at) => poi(`n${at}`)),
      ),
    ],
    ['a tile of another zoom', JSON.stringify({ line: 'tile', key: '15/1/1', ways: [], pois: [] })],
    [
      'a tile off the grid',
      JSON.stringify({ line: 'tile', key: '14/16384/1', ways: [], pois: [] }),
    ],
    [
      'a tile key with a leading zero',
      JSON.stringify({ line: 'tile', key: '14/01/1', ways: [], pois: [] }),
    ],
    [
      'a tile key with a sign',
      JSON.stringify({ line: 'tile', key: '14/+1/1', ways: [], pois: [] }),
    ],
    ['a closing line with a count missing', JSON.stringify({ line: 'end', counts: { tile: 0 } })],
  ])('refuses %s', (_, line) => judged(line, 'bad_form'));

  test.each([
    ['a kind of line that is none', JSON.stringify({ line: 'other' })],
    ['a line that is no object', '[1]'],
  ])('refuses %s', (_, line) => judged(line, 'unknown_kind'));

  test('a tile whose content is over four mebibytes', async () => {
    const long = Array.from({ length: 10_000 }, (_, at) => [10 + at / 1e7, 20]);
    const nodes = long.map((_, at) => at + 1);
    const ways = Array.from({ length: 40 }, (_, at) => way(at + 1, { nodes, geometry: long }));
    await judged(tile(1, ways), 'tile_too_large');
  });
});

describe('the whole way: map export of a made-up old database, then the import', () => {
  test('the tiles the old app maps onto arrive as they were read, and a second import changes nothing', async () => {
    const shadow = await started();
    const out = join(directory, 'map.jsonl');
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
