import { defineQuery, field, shape } from '@keelwerk/core';
import { processingBase } from '../base.ts';

/** What the tenant holds of processing, as counts (run by an operator): the import checks its mode corrections against the export with it. */
export const status = defineQuery(processingBase, {
  output: shape({
    modeOverrides: field.integer(),
    mapTiles: field.integer(),
    processedHours: field.integer(),
    segmentDays: field.integer(),
    dirtyRanges: field.integer(),
  }),
  principal: 'operator',
  *read(_input, ctx) {
    const { modeOverride, mapTile, processedHour, segmentDay, dirtyRange } = ctx.load.processing;
    const [modeOverrides, mapTiles, processedHours, segmentDays, dirtyRanges] = yield* ctx.all([
      modeOverride.count({}),
      mapTile.count({}),
      processedHour.count({}),
      segmentDay.count({}),
      dirtyRange.count({}),
    ]);
    return { modeOverrides, mapTiles, processedHours, segmentDays, dirtyRanges };
  },
});
