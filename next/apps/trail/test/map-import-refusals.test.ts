import { readFile, writeFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { mapKit } from './support/map-kit.ts';

const { started, way, poi, tile, end, written, imported, keysOf } = mapKit();

describe('what it refuses, with nothing written', () => {
  const refused = async (
    shadow: Awaited<ReturnType<typeof started>>,
    path: string,
    code: string,
    line?: number,
  ) => {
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
