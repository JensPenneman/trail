import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { fileDigest, sidecarOf } from '../ops/checksum.ts';
import { runExport, type Source } from '../ops/run-export.ts';
import { hashOf, oldDatabase, oldDevices } from './support/old-database.ts';

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-export-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

/** Runs the export on a made-up old database, counting what it asks of the connection. */
async function exportOf(
  argv: readonly string[],
  change: (source: Source, texts: string[]) => Source = (source) => source,
) {
  const { source } = await oldDatabase(60);
  const texts: string[] = [];
  const counted = { connects: 0, ends: 0 };
  const printed: string[] = [];
  const code = await runExport(
    argv,
    (text) => printed.push(text),
    async () => {
      counted.connects += 1;
      const recording: Source = {
        query: (text) => {
          texts.push(text);
          return source.query(text);
        },
        end: () => {
          counted.ends += 1;
          return source.end();
        },
      };
      return change(recording, texts);
    },
  );
  return { code, printed, texts, ...counted };
}

describe('the export reads one database and writes one file with its checksum', () => {
  test('one connection, closed; only reads, in one read-only transaction; the file and its sidecar are mode 0600', async () => {
    const out = join(directory, 'export.jsonl');
    const run = await exportOf(['--out', out]);
    expect(run).toMatchObject({ code: 0, connects: 1, ends: 1 });
    expect(run.texts[0]).toContain('pg_stat_activity');
    expect(run.texts[1]).toMatch(/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY$/);
    expect(run.texts.at(-1)).toBe('COMMIT');
    const verbs = new Set(run.texts.map((text) => text.split(' ')[0]));
    expect([...verbs].sort()).toEqual(
      ['BEGIN', 'COMMIT', 'CLOSE', 'DECLARE', 'FETCH', 'SELECT'].sort(),
    );
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    expect((await stat(sidecarOf(out))).mode & 0o777).toBe(0o600);
    expect((await readFile(sidecarOf(out), 'utf8')).split(' ')[0]).toBe(await fileDigest(out));
    // it writes where it was pointed and nowhere else
    expect((await readdir(directory)).sort()).toEqual(['export.jsonl', 'export.jsonl.sha256']);
    const lines = (await readFile(out, 'utf8')).trimEnd().split('\n');
    expect(JSON.parse(lines.at(-1) ?? '')).toEqual({
      line: 'end',
      counts: expect.objectContaining({ person: 2, device: 3, reject: 2, log: 15 }),
    });
  });

  test('what it prints holds counts and a digest, never a coordinate, a token, a hash or an address', async () => {
    const run = await exportOf(['--out', join(directory, 'export.jsonl')]);
    const text = run.printed.join('\n');
    expect(JSON.parse(text)).toMatchObject({ exported: true, counts: { person: 2, device: 3 } });
    for (const { token } of oldDevices) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(hashOf(token));
    }
    expect(text).not.toContain('example.test');
    expect(text).not.toContain('"lat"');
  });

  test('the path is judged before the database is opened', async () => {
    await mkdir(join(directory, 'checkout', '.git'), { recursive: true });
    await writeFile(join(directory, 'there.jsonl'), 'kept');
    for (const [argv, code] of [
      [[], 'no_out'],
      [['--out'], 'no_out'],
      [['--out', 'export.jsonl'], 'out_not_absolute'],
      [['--out', join(directory, 'checkout', 'export.jsonl')], 'out_in_checkout'],
      [['--out', join(directory, 'missing', 'export.jsonl')], 'out_directory_missing'],
    ] as const) {
      expect(await exportOf(argv)).toMatchObject({
        code: 1,
        printed: [`{"code":"${code}"}`],
        connects: 0,
      });
    }
    expect(await readdir(directory)).toEqual(['checkout', 'there.jsonl']);
  });

  test('a file that is there is never written over', async () => {
    const out = join(directory, 'there.jsonl');
    await writeFile(out, 'kept');
    expect(await exportOf(['--out', out])).toMatchObject({
      code: 1,
      printed: ['{"code":"out_exists"}'],
      ends: 1,
    });
    expect(await readFile(out, 'utf8')).toBe('kept');
    expect(await readdir(directory)).toEqual(['there.jsonl']);
  });

  test('the current app still connected: refused, nothing written, the connection closed', async () => {
    const run = await exportOf(['--out', join(directory, 'export.jsonl')], (source) => ({
      ...source,
      query: async (text) =>
        text.includes('pg_stat_activity') ? { rows: [{ n: 1 }] } : source.query(text),
    }));
    expect(run).toMatchObject({ code: 1, printed: ['{"code":"app_connected"}'], ends: 1 });
    expect(await readdir(directory)).toEqual([]);
  });

  test('a failure half way leaves no file, ends the connection, and prints only the code of the error', async () => {
    let fetches = 0;
    const run = await exportOf(['--out', join(directory, 'export.jsonl')], (source) => ({
      ...source,
      query: async (text) => {
        fetches += text.startsWith('FETCH') ? 1 : 0;
        if (text.startsWith('FETCH') && fetches === 3) {
          throw Object.assign(new Error('secret 50.123 trl_x'), { code: '57014' });
        }
        return source.query(text);
      },
    }));
    expect(run).toMatchObject({
      code: 1,
      printed: ['{"code":"failed","sqlstate":"57014"}'],
      ends: 1,
    });
    expect(await readdir(directory)).toEqual([]);
  });
});
