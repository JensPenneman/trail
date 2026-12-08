import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { fileDigest, sidecarOf } from '../ops/checksum.ts';
import { runMapExport } from '../ops/run-map-export.ts';
import { oldMapDatabase } from './support/old-map.ts';

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-map-export-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

/** Runs the map export on the made-up old database, counting its connections and the statements it sends. */
async function exportOf(argv: readonly string[], failAt?: string) {
  const { source } = await oldMapDatabase();
  const seen = { connects: 0, ends: 0, texts: [] as string[] };
  const printed: string[] = [];
  const code = await runMapExport(
    argv,
    (text) => printed.push(text),
    async () => {
      seen.connects += 1;
      return {
        query: (text, values) => {
          seen.texts.push(text);
          if (failAt !== undefined && text.includes(failAt)) throw new Error('made up');
          return source.query(text, values);
        },
        end: () => {
          seen.ends += 1;
          return source.end();
        },
      };
    },
  );
  return {
    code,
    printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>),
    ...seen,
  };
}

const lines = async (path: string) =>
  (await readFile(path, 'utf8'))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe('the map export', () => {
  test('writes one line a tile of the current app with its ways and stops as that app reads them, then the counts', async () => {
    const out = join(directory, 'map.jsonl');
    const run = await exportOf(['--out', out]);
    expect(run).toMatchObject({ code: 0, connects: 1, ends: 1 });
    expect(await lines(out)).toEqual([
      {
        line: 'tile',
        key: '14/100/200',
        ways: [
          // the newer row of way 1 (the ready build's) wins; way 3 of a build still importing is not read
          {
            id: 1,
            kind: 'primary',
            nodes: [11, 12],
            geometry: [
              [10, 20],
              [10.001, 20],
            ],
            name: 'New Street',
            service: null,
          },
          {
            id: 2,
            kind: 'rail',
            nodes: [21, 22, 23],
            geometry: [
              [10, 20.001],
              [10.001, 20.001],
              [10.002, 20.001],
            ],
            name: null,
            service: 'siding',
          },
        ],
        pois: [{ id: 'n7', kind: 'station', lat: 20.0005, lon: 10.0005, name: 'Central' }],
      },
      {
        line: 'tile',
        key: '14/101/200',
        ways: [expect.objectContaining({ id: 2 })],
        pois: [],
      },
      { line: 'end', counts: { tile: 2, way: 3, poi: 1 } },
    ]);
    // a tile that failed and one at another zoom are not in it
    expect(run.printed).toEqual([
      { exported: true, counts: { tile: 2, way: 3, poi: 1 }, sha256: await fileDigest(out) },
    ]);
  });

  test('only reads, in one read-only transaction; the file and its sidecar are mode 0600 and nothing else is written', async () => {
    const out = join(directory, 'map.jsonl');
    const run = await exportOf(['--out', out]);
    expect(run.texts[0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    expect(run.texts.at(-1)).toBe('COMMIT');
    expect(run.texts.every((text) => /^(BEGIN|COMMIT|SELECT|WITH)/.test(text))).toBe(true);
    for (const path of [out, sidecarOf(out)]) {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
    expect((await readFile(sidecarOf(out), 'utf8')).split(' ')[0]).toBe(await fileDigest(out));
    expect((await readdir(directory)).sort()).toEqual(['map.jsonl', 'map.jsonl.sha256']);
  });

  test.each([
    ['no --out', [], 'no_out'],
    ['a relative path', ['--out', 'map.jsonl'], 'out_not_absolute'],
    [
      'a directory that is not there',
      ['--out', join('/', 'no-such-directory-here', 'map.jsonl')],
      'out_directory_missing',
    ],
  ])('refuses %s before it connects', async (_, argv, code) => {
    const run = await exportOf(argv);
    expect(run).toMatchObject({ code: 1, printed: [{ code }], connects: 0, ends: 0 });
  });

  test('refuses a path inside a git checkout before it connects', async () => {
    await mkdir(join(directory, 'checkout', '.git'), { recursive: true });
    const run = await exportOf(['--out', join(directory, 'checkout', 'map.jsonl')]);
    expect(run).toMatchObject({
      code: 1,
      printed: [{ code: 'out_in_checkout' }],
      connects: 0,
      ends: 0,
    });
  });

  test('never writes over a file that is there', async () => {
    const out = join(directory, 'map.jsonl');
    await mkdir(out);
    const run = await exportOf(['--out', out]);
    expect(run).toMatchObject({ code: 1, printed: [{ code: 'out_exists' }], ends: 1 });
    expect((await stat(out)).isDirectory()).toBe(true);
  });

  test('a failure in the middle prints its code only, removes what it made and closes its connection', async () => {
    const out = join(directory, 'map.jsonl');
    const run = await exportOf(['--out', out], 'osm_tile_ways');
    expect(run).toMatchObject({ code: 1, printed: [{ code: 'failed' }], connects: 1, ends: 1 });
    expect(await readdir(directory)).toEqual([]);
  });
});
