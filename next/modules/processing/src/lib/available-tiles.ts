import type { DecideContext, Gen } from '@keelwerk/core';
import type { TileKey } from '@trail-next/pipeline/processing/tile-cover';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { frameLimit } from './frame-limit.ts';

/** Which of the tiles the map import brought: the index rows only, so no map data is held. */
export function* availableTiles(
  ctx: DecideContext<ProcessingBase>,
  keys: ReadonlySet<TileKey>,
): Gen<Set<TileKey>> {
  const found = new Set<TileKey>();
  for (const chunk of chunksOf([...keys].sort(), frameLimit)) {
    const rows = yield* ctx.load.processing.mapTile.many({
      where: { key: { in: chunk } },
      limit: chunk.length,
    });
    for (const row of rows) found.add(row.key);
  }
  return found;
}
