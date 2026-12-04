import type { DecideContext, Draft, Gen, Id } from '@keelwerk/core';
import { defaultProcessingConfig } from '@trail-next/pipeline/processing/processing-config';
import { processingVersions } from '@trail-next/pipeline/processing/processing-version';
import { runPipeline } from '@trail-next/pipeline/processing/run-pipeline';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { frameLimit } from './frame-limit.ts';
import { hoursBetween } from './hours-between.ts';
import { hoursPerLoad } from './hours-per-load.ts';
import { noPass, type PassCounts } from './pass-counts.ts';
import { randomRowId } from './random-row-id.ts';
import { rawPointsOf } from './raw-points-of.ts';
import { rowsOfResult } from './rows-of-result.ts';

/**
 * One pass over one device, in the one unit of the caller: it takes the device's dirty rows (at
 * most 1,000), reads the hour rows of the range they span, runs the pipeline over all of it (no
 * map data, no visits, trips or corrections yet), replaces the processed hours and segment days
 * of the range whole (a row that is no longer needed is overwritten, then archived, so that its
 * place is free), archives the dirty rows it took and writes the device's state.
 */
export function* runPass(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
): Gen<{ events: Draft[]; counts: PassCounts }> {
  const device = yield* ctx.load.devices.device.byId(deviceId);
  const dirty = yield* ctx.load.processing.dirtyRange.many({
    where: { deviceId },
    limit: frameLimit,
  });
  if (device === undefined || dirty.length === 0) return { events: [], counts: noPass };
  const owner = { personId: device.personId, deviceId };
  const from = Math.min(...dirty.map((row) => row.rangeFrom.epochMilliseconds)) / 1000;
  const to = Math.max(...dirty.map((row) => row.rangeTo.epochMilliseconds)) / 1000;
  const keys = hoursBetween(from, to);
  const days = [...new Set(keys.map((key) => key.slice(0, 10)))];

  const { trackHour } = ctx.load.tracks;
  const { processedHour, segmentDay } = ctx.load.processing;
  const [read, hoursStored, daysStored, state] = yield* ctx.all([
    ctx.all(
      chunksOf(keys).map((hour) =>
        trackHour.many({ where: { deviceId, hour: { in: hour } }, limit: hoursPerLoad }),
      ),
    ),
    ctx.all(
      chunksOf(keys).map((hour) =>
        processedHour.many({ where: { deviceId, hour: { in: hour } }, limit: hoursPerLoad }),
      ),
    ),
    ctx.all(
      chunksOf(days).map((day) =>
        segmentDay.many({ where: { deviceId, day: { in: day } }, limit: hoursPerLoad }),
      ),
    ),
    ctx.load.processing.processingState.byId(
      deviceId as string as Id<'processing.processingState'>,
    ),
  ]);
  const hourRows = read.flat();
  const points = rawPointsOf(hourRows.map((row) => row.content));
  const result = runPipeline(
    points,
    [],
    { trips: [], overrides: [], map: null, available: new Set() },
    defaultProcessingConfig,
  );
  const wanted = rowsOfResult(result);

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
  const versions = { ...processingVersions, lastPassAt: ctx.clock.now() };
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
    counts: {
      dirtyRows: dirty.length,
      hoursRead: hourRows.length,
      points: points.length,
      hoursWritten: wanted.hours.size,
      daysWritten: wanted.days.size,
      segments: result.segments.length,
    },
  };
}
