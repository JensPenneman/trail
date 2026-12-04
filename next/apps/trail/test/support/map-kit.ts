import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { sidecarOf, sidecarText } from '../../ops/checksum.ts';
import { runMapImport } from '../../ops/run-map-import.ts';
import { useShadow } from './use-shadow.ts';

/**
 * What the tests of the map import share: the directory of one test case (made before it and
 * removed after), the shadow they start, builders of the lines of a made-up map file, the file
 * written with its sidecar, and a run of the import program against the shadow.
 */
export function mapKit() {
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
  const poi = (id: string) => ({
    id,
    kind: 'station',
    lat: 20.0005,
    lon: 10.0005,
    name: 'Central',
  });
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

  return {
    started,
    directory: () => directory,
    way,
    poi,
    tile,
    end,
    written,
    imported,
    keysOf,
  };
}
