import type { MapData } from '@trail-next/pipeline/processing/map-data';
import type { TileKey } from '@trail-next/pipeline/processing/tile-cover';

/** The map data a pass works with: the tiles it has and what they hold. */
export interface TileSource {
  readonly map: MapData | null;
  readonly available: ReadonlySet<TileKey>;
}

/** No map data at all: nothing is mapped. The map unit replaces it with the stored tiles. */
export const noTiles: TileSource = { map: null, available: new Set() };
