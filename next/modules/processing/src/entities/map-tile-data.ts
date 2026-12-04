import { defineEntity, type EntityType, field } from '@keelwerk/core';

/**
 * What a tile holds, as one JSON text `{ ways, pois }` (see `OsmWay` and `OsmPoi`), under the id of
 * its `mapTile` row and the same `key`. A pass loads it only for the tiles its moves cross.
 */
const mapTileDataDef = defineEntity({
  prefix: 'mtd',
  history: 'state',
  reason: 'Public map data that the import replaces whole.',
  fields: {
    key: field.text({ maxLength: 20 }).index(),
    content: field.text(),
  },
  indexes: [{ fields: ['key'], unique: true }],
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface MapTileData extends EntityType<typeof mapTileDataDef> {}
export const mapTileData: MapTileData = mapTileDataDef;
