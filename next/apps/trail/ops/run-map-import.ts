import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { unknownArgument } from './arguments.ts';
import { codeOf } from './call.ts';
import { hashedLines, verifiedFile } from './checksum.ts';
import { type Closing, readMapLine, type Tile } from './map-form.ts';
import { mapLimits } from './map-limits.ts';
import { openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import { linesOf } from './stdin-lines.ts';

/** Tiles of one call and the most characters of their content (a tile alone may be more): a call is one short unit of the app. */
const batch = { tiles: 25, chars: 1024 * 1024 };

/** What a tile of a file adds up to. */
interface Counts {
  tile: number;
  way: number;
  poi: number;
}

/**
 * The tiles of the lines of a map file, each judged strictly (`readMapLine`), then the closing line
 * whose counts must equal what was read; a file with no closing line, a line after it or a tile
 * twice is refused.
 */
async function* tilesOf(lines: AsyncIterable<string>): AsyncGenerator<Tile, Counts> {
  const keys = new Set<string>();
  const read: Counts = { tile: 0, way: 0, poi: 0 };
  let closing: Closing | undefined;
  let number = 0;
  for await (const text of lines) {
    number += 1;
    if (closing !== undefined) throw new Refusal('out_of_order', { kind: '?', number });
    const line = readMapLine(text, number);
    if ('end' in line) {
      closing = line.end;
      continue;
    }
    const { tile } = line;
    if (keys.has(tile.key) || keys.size >= mapLimits.tiles) {
      throw new Refusal('bad_form', { kind: 'tile', number });
    }
    keys.add(tile.key);
    read.tile += 1;
    read.way += tile.wayCount;
    read.poi += tile.poiCount;
    yield tile;
  }
  if (closing === undefined) throw new Refusal('no_end');
  if (closing.tile !== read.tile || closing.way !== read.way || closing.poi !== read.poi) {
    throw new Refusal('count_differs', { kind: 'end', number });
  }
  return read;
}

/** The tiles in the lines of a file's text, and, once they are read, whether the text is the one that has the digest `expected`. */
async function* checked(path: string, expected: string): AsyncGenerator<Tile, Counts> {
  const read = hashedLines(linesOf(createReadStream(path)));
  const counts = yield* tilesOf(read.lines);
  if (read.digest() !== expected) throw new Refusal('checksum_differs');
  return counts;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * The map import (an ops program): `--file <path>` names a map file written by the map export (its
 * SHA-256 beside it in `<path>.sha256`). The file is read to its end and judged whole before
 * anything is written: its digest equals the sidecar's, every line is of the exact form and within
 * the bounds, no tile comes twice, the counts equal the closing line's. Then the tiles go to the
 * tenant in calls of at most 25 tiles (about a mebibyte); a tile that is there with the same content is left alone, one
 * with other content is replaced, so the same file twice changes nothing the second time and the
 * program may run while the app serves. `--check-only` stops after the judging and starts no runtime.
 * Prints one line of counts (and how many were created, replaced and left alone) or `{ code, kind,
 * line }`: never a value. Its one runtime is stopped at the end, whatever happened.
 */
export async function runMapImport(
  argv: readonly string[],
  print: (text: string) => void,
  env: Readonly<Record<string, string | undefined>>,
  deps: { open?: typeof openOperator } = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    if (unknownArgument(argv, ['--check-only'], ['--file'])) throw new Refusal('unknown_argument');
    const path = argv[argv.indexOf('--file') + 1];
    if (argv.indexOf('--file') < 0 || path === undefined) throw new Refusal('no_file');
    const whole = await verifiedFile(path);
    const counts: Counts = { tile: 0, way: 0, poi: 0 };
    const judged = tilesOf(whole.lines);
    for (let next = await judged.next(); !next.done; next = await judged.next()) {
      counts.way += next.value.wayCount;
      counts.poi += next.value.poiCount;
      counts.tile += 1;
    }
    if (argv.includes('--check-only')) {
      print(JSON.stringify({ checkOnly: true, ...counts }));
      return 0;
    }
    operator = await (deps.open ?? openOperator)(env, 'map import');
    const { invoke } = operator;
    const done = { created: 0, replaced: 0, unchanged: 0 };
    let pending: Tile[] = [];
    let chars = 0;
    const send = async () => {
      if (pending.length === 0) return;
      const rows = pending.map((tile) => ({
        key: tile.key,
        build: sha256(tile.content),
        wayCount: tile.wayCount,
        poiCount: tile.poiCount,
        content: tile.content,
      }));
      pending = [];
      chars = 0;
      const result = (await invoke('processing.importMapTiles', {
        rows: JSON.stringify(rows),
      })) as typeof done;
      done.created += result.created;
      done.replaced += result.replaced;
      done.unchanged += result.unchanged;
    };
    const again = checked(path, whole.digest);
    for (let next = await again.next(); !next.done; next = await again.next()) {
      const tile = next.value;
      if (pending.length >= batch.tiles || chars + tile.content.length > batch.chars) await send();
      pending.push(tile);
      chars += tile.content.length;
    }
    await send();
    print(JSON.stringify({ imported: true, ...counts, ...done }));
    return 0;
  } catch (error) {
    print(
      JSON.stringify(
        error instanceof Refusal
          ? { code: error.code, kind: error.kind, line: error.lineNumber }
          : { code: codeOf(error) ?? 'failed' },
      ),
    );
    return 1;
  } finally {
    await operator?.stop();
  }
}
