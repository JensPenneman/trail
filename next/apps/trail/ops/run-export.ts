import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { open, stat, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { sidecarOf, sidecarText } from './checksum.ts';
import { endLine, lineStatements, openSessions, stateLine } from './export-sql.ts';
import { Refusal } from './refusal.ts';

/** The rows one fetch from a cursor takes. */
const batchSize = 1000;
/** The members a closing printout names: counts of lines by kind, never a value. */
const kindOf = (line: string) => {
  const start = line.indexOf(': "') + 3;
  return line.slice(start, line.indexOf('"', start));
};

export const insideCheckout = (path: string) => {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
};

/** The five-character code of a database error, which names no value. */
export const sqlstateOf = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.length === 5 ? code : undefined;
};

/** What the export needs of the database it reads: statements and the end of its one connection. */
export interface Source {
  query(text: string): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
  end(): Promise<void>;
}

/**
 * The export of the current app's database (an ops program that only reads): one connection, one
 * read-only transaction at the snapshot, the export's lines written to the file `--out <path>`
 * (absolute, not inside a git checkout, not there yet, mode 0600) and its SHA-256 beside it in
 * `<path>.sha256` (mode 0600). It refuses while another session of its role is open (the current
 * app must be stopped). A failed export removes the files it made. Prints one line of counts of
 * lines by kind and the digest, or `{ code }`: never a value, never the database's own message.
 */
export async function runExport(
  argv: readonly string[],
  print: (text: string) => void,
  connect: () => Promise<Source>,
): Promise<number> {
  let source: Source | undefined;
  const made: string[] = [];
  try {
    const path = argv[argv.indexOf('--out') + 1];
    if (argv.indexOf('--out') < 0 || path === undefined) throw new Refusal('no_out');
    if (!isAbsolute(path)) throw new Refusal('out_not_absolute');
    if (insideCheckout(path)) throw new Refusal('out_in_checkout');
    if (!(await stat(dirname(path)).catch(() => undefined))?.isDirectory()) {
      throw new Refusal('out_directory_missing');
    }
    source = await connect();
    const db = source;
    const sessions = Number((await db.query(openSessions)).rows[0]?.n);
    if (sessions !== 0) throw new Refusal('app_connected');
    // `wx`: never over a file that is there
    const file = await open(path, 'wx', 0o600).catch((error: unknown) => {
      throw (error as { code?: string }).code === 'EEXIST' ? new Refusal('out_exists') : error;
    });
    made.push(path);
    const hash = createHash('sha256');
    const counts: Record<string, number> = {};
    let bytes = 0;
    try {
      const write = async (rows: readonly Record<string, unknown>[]) => {
        let text = '';
        for (const row of rows) {
          const line = String(row.line);
          text += `${line}\n`;
          counts[kindOf(line)] = (counts[kindOf(line)] ?? 0) + 1;
        }
        hash.update(text);
        bytes += Buffer.byteLength(text);
        await file.write(text);
      };
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await write((await db.query(stateLine)).rows);
      for (const statement of lineStatements) {
        await db.query(`DECLARE export_lines NO SCROLL CURSOR FOR ${statement}`);
        for (;;) {
          const { rows } = await db.query(`FETCH ${batchSize} FROM export_lines`);
          if (rows.length === 0) break;
          await write(rows);
        }
        await db.query('CLOSE export_lines');
      }
      await write((await db.query(endLine)).rows);
      await db.query('COMMIT');
      await file.sync();
    } finally {
      await file.close();
    }
    const digest = hash.digest('hex');
    const sidecar = await open(sidecarOf(path), 'wx', 0o600);
    made.push(sidecarOf(path));
    try {
      await sidecar.writeFile(sidecarText(digest, basename(path)));
      await sidecar.sync();
    } finally {
      await sidecar.close();
    }
    print(JSON.stringify({ exported: true, counts, bytes, sha256: digest }));
    return 0;
  } catch (error) {
    // what this run made holds the whole history and no end: not left behind (a file that was there is not ours)
    if (!(error instanceof Refusal && error.code === 'out_exists')) {
      await Promise.all(made.map((path) => unlink(path).catch(() => undefined)));
    }
    print(
      JSON.stringify(
        error instanceof Refusal
          ? { code: error.code }
          : { code: 'failed', sqlstate: sqlstateOf(error) },
      ),
    );
    return 1;
  } finally {
    await source?.end().catch(() => undefined);
  }
}
