import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { processingBase } from '../base.ts';
import { badMapTiles } from '../errors/bad-map-tiles.ts';
import { randomRowId } from '../lib/random-row-id.ts';

/** The most tiles one call takes: a load answers at most 1,000 rows. */
const tilesPerCall = 500;

interface Line {
  readonly key: string;
  readonly build: string;
  readonly wayCount: number;
  readonly poiCount: number;
  readonly content: string;
}

/**
 * Takes in map tiles (run by an operator), as a list in JSON of `{ key, build, wayCount, poiCount,
 * content }`, at most 500 a call. A tile that is not there is created; one whose `build` is the
 * same is left as it is (nothing is written); one with another build is replaced whole. The import
 * program has judged the content: it is public map data and is stored as it comes. Answers how many
 * of each.
 */
export const importMapTiles = defineCommand(processingBase, {
  input: shape({ rows: field.text({ maxLength: 8_388_608 }) }),
  output: shape({
    created: field.integer(),
    replaced: field.integer(),
    unchanged: field.integer(),
  }),
  errors: [badMapTiles],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const lines = JSON.parse(input.rows) as Line[];
    const keys = lines.map((line) => line.key);
    if (lines.length > tilesPerCall) throw badMapTiles({ reason: 'too_many' });
    if (new Set(keys).size !== keys.length) throw badMapTiles({ reason: 'key_twice' });
    const { mapTile, mapTileData } = ctx.load.processing;
    const [tiles, data] = yield* ctx.all([
      mapTile.many({ where: { key: { in: keys } }, limit: tilesPerCall }),
      mapTileData.many({ where: { key: { in: keys } }, limit: tilesPerCall }),
    ]);
    const tileOf = new Map(tiles.map((row) => [row.key, row]));
    const dataOf = new Map(data.map((row) => [row.key, row]));
    const writes = ctx.write.processing;
    const events = [];
    let created = 0;
    let replaced = 0;
    for (const { key, build, wayCount, poiCount, content } of lines) {
      const tile = tileOf.get(key);
      const held = dataOf.get(key);
      if (tile === undefined || held === undefined) {
        const id = yield* randomRowId<'processing.mapTile'>(ctx);
        events.push(
          writes.mapTile.create({ id, key, build, wayCount, poiCount }),
          writes.mapTileData.create({
            id: id as string as Id<'processing.mapTileData'>,
            key,
            content,
          }),
        );
        created += 1;
      } else if (tile.build !== build) {
        events.push(
          writes.mapTile.update(tile, { build, wayCount, poiCount }),
          writes.mapTileData.update(held, { content }),
        );
        replaced += 1;
      }
    }
    return {
      events,
      result: { created, replaced, unchanged: lines.length - created - replaced },
    };
  },
});
