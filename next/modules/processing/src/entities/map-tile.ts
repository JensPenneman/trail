import { defineEntity, type EntityType, field } from '@keelwerk/core';

/**
 * One map tile the pass may map moves onto, as the map import brought it: `key` is `14/x/y` (the
 * tile's place at zoom 14), `build` the SHA-256 of the tile's content, the counts what it holds.
 * The row is only the index: the ways and stops are in the `mapTileData` row of the same id, so that
 * the pass learns which tiles exist without loading what they hold. Map data is public and plain;
 * only the import writes it.
 */
const mapTileDef = defineEntity({
  prefix: 'mtl',
  history: 'state',
  reason: 'Public map data that the import replaces whole.',
  fields: {
    key: field.text({ maxLength: 20 }).index(),
    build: field.text({ maxLength: 64 }),
    wayCount: field.integer(),
    poiCount: field.integer(),
  },
  indexes: [{ fields: ['key'], unique: true }],
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface MapTile extends EntityType<typeof mapTileDef> {}
export const mapTile: MapTile = mapTileDef;
