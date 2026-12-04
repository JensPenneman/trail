import type { DecideContext, Draft, EffectDraft, Gen, Id } from '@keelwerk/core';
import { defaultProcessingConfig } from '@trail-next/pipeline/processing/processing-config';
import { processingVersions } from '@trail-next/pipeline/processing/processing-version';
import {
  inferWindow,
  mapPiece,
  piecesToMap,
  planWindow,
} from '@trail-next/pipeline/processing/run-pipeline';
import type { ProcessingBase } from '../base.ts';
import { armPass } from './arm-pass.ts';
import { availableTiles } from './available-tiles.ts';
import { chunksOf } from './chunks-of.ts';
import { frameLimit } from './frame-limit.ts';
import { hoursBetween } from './hours-between.ts';
import { hoursPerLoad } from './hours-per-load.ts';
import { mapDataOf } from './map-data-of.ts';
import { overridesOf } from './overrides-of.ts';
import { noPass, type PassCounts } from './pass-counts.ts';
import { randomRowId } from './random-row-id.ts';
import { readWindow } from './read-window.ts';
import { rowsOfResult } from './rows-of-result.ts';

/**
 * One pass over one device, in the one unit of the caller: it takes the device's dirty rows (at
 * most `limit`, 1,000 by default), reads the hour rows of the range they span a few at a time
 * (`readWindow`), runs the pipeline over the points, visits, trips and corrections of the range
 * (moves are mapped onto the tiles the map import brought, a piece of the plan at a time), replaces the processed hours and segment days of the range whole (a row that is
 * no longer needed is overwritten, then archived, so that its place is free), archives the dirty
 * rows it took and writes the device's state. A dirty row written after it took its own stays for
 * the next pass; when `limit` rows were taken more may wait, and it arms the next pass.
 */
export function* runPass(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  limit = frameLimit,
): Gen<{ events: Draft[]; effects: EffectDraft[]; counts: PassCounts }> {
  const device = yield* ctx.load.devices.device.byId(deviceId);
  const dirty = yield* ctx.load.processing.dirtyRange.many({ where: { deviceId }, limit });
  if (device === undefined || dirty.length === 0)
    return { events: [], effects: [], counts: noPass };
  const owner = { personId: device.personId, deviceId };
  const from = Math.min(...dirty.map((row) => row.rangeFrom.epochMilliseconds)) / 1000;
  const to = Math.max(...dirty.map((row) => row.rangeTo.epochMilliseconds)) / 1000;
  const keys = hoursBetween(from, to);
  const days = [...new Set(keys.map((key) => key.slice(0, 10)))];

  const records = yield* readWindow(ctx, deviceId, keys);
  const { processedHour, segmentDay } = ctx.load.processing;
  const overrides = yield* overridesOf(ctx, deviceId, from, to);
  const [hoursStored, daysStored, state] = yield* ctx.all([
    ctx.all(
      chunksOf(keys, hoursPerLoad).map((hour) =>
        processedHour.many({ where: { deviceId, hour: { in: hour } }, limit: hoursPerLoad }),
      ),
    ),
    ctx.all(
      chunksOf(days, hoursPerLoad).map((day) =>
        segmentDay.many({ where: { deviceId, day: { in: day } }, limit: hoursPerLoad }),
      ),
    ),
    ctx.load.processing.processingState.byId(
      deviceId as string as Id<'processing.processingState'>,
    ),
  ]);
  const plan = planWindow(records.points, records.visits, defaultProcessingConfig, overrides);
  const available = yield* availableTiles(ctx, plan.tiles);
  // The map data a piece at a time, as the plan cut the moves: a long window never holds all of it.
  // Without any tile of the window's moves nothing is mapped, as with no map data at all.
  const mappings = [];
  for (const piece of piecesToMap(plan, available)) {
    const map = yield* mapDataOf(ctx, piece.tiles);
    mappings.push(...mapPiece(plan, piece, map, undefined, defaultProcessingConfig));
  }
  const mapping = available.size > 0;
  const result = inferWindow(
    plan,
    mappings,
    {
      trips: records.trips,
      overrides,
      mapping,
      available,
      rail: mapping ? { available, stretches: [], waiting: true } : null,
    },
    defaultProcessingConfig,
  );
  const wanted = rowsOfResult(result, deviceId);

  const events: Draft[] = [];
  const writes = ctx.write.processing;
  const storedHours = new Map(hoursStored.flat().map((row) => [row.hour, row]));
  for (const [hour, content] of wanted.hours) {
    const row = storedHours.get(hour);
    storedHours.delete(hour);
    if (row === undefined) {
      events.push(
        writes.processedHour.create({
          id: yield* randomRowId<'processing.processedHour'>(ctx),
          ...owner,
          hour,
          content,
        }),
      );
    } else if (row.content !== content) events.push(writes.processedHour.update(row, { content }));
  }
  for (const row of storedHours.values()) {
    events.push(
      writes.processedHour.update(row, { hour: `x${row.id}`, content: '' }),
      writes.processedHour.archive(row),
    );
  }
  const storedDays = new Map(daysStored.flat().map((row) => [row.day, row]));
  for (const [day, content] of wanted.days) {
    const row = storedDays.get(day);
    storedDays.delete(day);
    if (row === undefined) {
      events.push(
        writes.segmentDay.create({
          id: yield* randomRowId<'processing.segmentDay'>(ctx),
          ...owner,
          day,
          content,
        }),
      );
    } else if (row.content !== content) events.push(writes.segmentDay.update(row, { content }));
  }
  for (const row of storedDays.values()) {
    events.push(
      writes.segmentDay.update(row, { day: `x${row.id}`, content: '' }),
      writes.segmentDay.archive(row),
    );
  }
  for (const row of dirty) events.push(writes.dirtyRange.archive(row));
  const now = ctx.clock.now();
  const versions = { ...processingVersions, lastPassAt: now };
  events.push(
    state === undefined
      ? writes.processingState.create({
          id: deviceId as string as Id<'processing.processingState'>,
          personId: device.personId,
          ...versions,
        })
      : writes.processingState.update(state, versions),
  );
  return {
    events,
    effects: dirty.length === limit ? [armPass(deviceId, now, undefined)] : [],
    counts: {
      dirtyRows: dirty.length,
      hoursRead: records.hours,
      points: records.points.length,
      hoursWritten: wanted.hours.size,
      daysWritten: wanted.days.size,
      segments: result.segments.length,
    },
  };
}
