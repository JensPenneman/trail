import type { DecideContext, Gen } from '@keelwerk/core';
import type { MapData, OsmPoi, OsmWay } from '@trail-next/pipeline/processing/map-data';
import type { TileKey } from '@trail-next/pipeline/processing/tile-cover';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';

/** The tiles one load of data rows asks for: a chunk is held whole until it is read, so it is kept small. */
const tilesPerLoad = 64;

/**
 * The ways and stops of the tiles (which the import brought), a few tiles at a time. A way that
 * lies in more than one tile comes once, from the first tile in key order.
 */
export function* mapDataOf(
  ctx: DecideContext<ProcessingBase>,
  keys: ReadonlySet<TileKey>,
): Gen<MapData> {
  const ways = new Map<number, OsmWay>();
  const pois = new Map<string, OsmPoi>();
  for (const chunk of chunksOf([...keys].sort(), tilesPerLoad)) {
    const rows = yield* ctx.load.processing.mapTileData.many({
      where: { key: { in: chunk } },
      limit: chunk.length,
    });
    for (const row of [...rows].sort((a, b) => (a.key < b.key ? -1 : 1))) {
      const tile = JSON.parse(row.content) as { ways: OsmWay[]; pois: OsmPoi[] };
      for (const way of tile.ways) if (!ways.has(way.id)) ways.set(way.id, way);
      for (const poi of tile.pois) if (!pois.has(poi.id)) pois.set(poi.id, poi);
    }
  }
  return { ways: [...ways.values()], pois: [...pois.values()] };
}
