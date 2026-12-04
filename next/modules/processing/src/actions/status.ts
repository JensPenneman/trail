import { defineQuery, field, shape } from '@keelwerk/core';
import { processingVersions } from '@trail-next/pipeline/processing/processing-version';
import { processingBase } from '../base.ts';

/** The most devices the count of the stale ones reads (the framework answers at most 1,000 rows). */
const mostDevices = 1000;

/**
 * What the tenant holds of processing, as counts (run by an operator): the import checks its mode
 * corrections against the export with it, and the requeue reads `staleDevices` to know that the
 * work it started took place: the devices that have hour rows and whose last pass is not at the
 * current versions of the algorithms (or that never had one).
 */
export const status = defineQuery(processingBase, {
  output: shape({
    modeOverrides: field.integer(),
    mapTiles: field.integer(),
    processedHours: field.integer(),
    segmentDays: field.integer(),
    dirtyRanges: field.integer(),
    staleDevices: field.integer(),
  }),
  principal: 'operator',
  *read(_input, ctx) {
    const { modeOverride, mapTile, processedHour, segmentDay, dirtyRange, processingState } =
      ctx.load.processing;
    const [modeOverrides, mapTiles, processedHours, segmentDays, dirtyRanges, devices, states] =
      yield* ctx.all([
        modeOverride.count({}),
        mapTile.count({}),
        processedHour.count({}),
        segmentDay.count({}),
        dirtyRange.count({}),
        ctx.load.devices.device.many({ limit: mostDevices }),
        processingState.many({ limit: mostDevices }),
      ]);
    const current = new Set(
      states
        .filter(
          (state) =>
            state.averaged === processingVersions.averaged &&
            state.mapped === processingVersions.mapped &&
            state.inferred === processingVersions.inferred,
        )
        .map((state) => String(state.id)),
    );
    let staleDevices = 0;
    for (const device of devices) {
      if (current.has(String(device.id))) continue;
      const [hour] = yield* ctx.load.tracks.trackHour.many({
        where: { deviceId: device.id },
        limit: 1,
      });
      if (hour !== undefined) staleDevices += 1;
    }
    return { modeOverrides, mapTiles, processedHours, segmentDays, dirtyRanges, staleDevices };
  },
});
