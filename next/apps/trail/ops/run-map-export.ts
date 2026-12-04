import { createHash } from 'node:crypto';
import { open, stat, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute } from 'node:path';
import { decodeGeometry } from '@trail-next/pipeline/mapdata/geometry-codec';
import { sidecarOf, sidecarText } from './checksum.ts';
import { tileContent, tileList } from './map-export-sql.ts';
import { mapLimits } from './map-limits.ts';
import { Refusal } from './refusal.ts';
import { insideCheckout, sqlstateOf } from './run-export.ts';

type Row = Record<string, unknown>;

/** What the map export needs of the database it reads: statements and the end of its one connection. */
interface MapSource {
  query(text: string, values?: readonly unknown[]): Promise<{ readonly rows: readonly Row[] }>;
  end(): Promise<void>;
}

/** A way or a stop of the statement's rows as the map file spells it. */
function itemsOf(rows: readonly Row[]) {
  const ways: unknown[] = [];
  const pois: unknown[] = [];
  for (const row of rows) {
    if (row.element === 'poi') {
      pois.push({ id: row.id, kind: row.kind, lat: row.lat, lon: row.lon, name: row.name });
      continue;
    }
    const nodes = (row.nodes as string[]).map(Number);
    const geometry = decodeGeometry(row.geometry as Uint8Array);
    if (nodes.length !== geometry.length) throw new Refusal('bad_way');
    ways.push({
      id: Number(row.id),
      kind: row.kind,
      nodes,
      geometry,
      name: row.name,
      service: row.service,
    });
  }
  return { ways, pois };
}

/**
 * The map export of the current app's database (an ops program that only reads): one connection, one
 * read-only transaction at one snapshot, one line for each tile the current app maps onto
 * (`{ line: 'tile', key: '14/x/y', ways, pois }`) and a closing line with the counts, to the file
 * `--out <path>` (absolute, not inside a git checkout, not there yet, mode 0600) and its SHA-256
 * beside it in `<path>.sha256`. A tile is read and written on its own, so memory is one tile. A failed
 * export removes the files it made. Prints one line of counts and the digest, or `{ code }`.
 */
export async function runMapExport(
  argv: readonly string[],
  print: (text: string) => void,
  connect: () => Promise<MapSource>,
): Promise<number> {
  let source: MapSource | undefined;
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
    const file = await open(path, 'wx', 0o600).catch((error: unknown) => {
      throw (error as { code?: string }).code === 'EEXIST' ? new Refusal('out_exists') : error;
    });
    made.push(path);
    const hash = createHash('sha256');
    const counts = { tile: 0, way: 0, poi: 0 };
    try {
      const write = async (line: unknown) => {
        const text = `${JSON.stringify(line)}\n`;
        hash.update(text);
        await file.write(text);
      };
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const tiles = (await db.query(tileList)).rows;
      if (tiles.length > mapLimits.tiles) throw new Refusal('too_many_tiles');
      for (const { x, y } of tiles) {
        const { ways, pois } = itemsOf((await db.query(tileContent, [x, y])).rows);
        await write({ line: 'tile', key: `14/${x}/${y}`, ways, pois });
        counts.tile += 1;
        counts.way += ways.length;
        counts.poi += pois.length;
      }
      await write({ line: 'end', counts });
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
    print(JSON.stringify({ exported: true, counts, sha256: digest }));
    return 0;
  } catch (error) {
    // a file that was there is not ours; what this run made is not a whole export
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
