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
import { chooseCore } from './choose-core.ts';
import { chunksOf } from './chunks-of.ts';
import { cutPiece } from './cut-piece.ts';
import { frameLimit } from './frame-limit.ts';
import { growWindow } from './grow-window.ts';
import { hourStart } from './hour-start.ts';
import { hoursBetween } from './hours-between.ts';
import { hoursPerLoad } from './hours-per-load.ts';
import { keptPoints } from './kept-points.ts';
import { loadStored } from './load-stored.ts';
import { mapDataOf } from './map-data-of.ts';
import { overridesOf } from './overrides-of.ts';
import { ownEnd } from './own-end.ts';
import { noPass, type PassCounts } from './pass-counts.ts';
import { pickGroup } from './pick-group.ts';
import { randomRowId } from './random-row-id.ts';
import { recordsOf } from './records-of.ts';
import { rowsOfResult } from './rows-of-result.ts';
import { stayBeforeOf } from './stay-before-of.ts';
import type { StoredSegment } from './stored-segment.ts';
import { windowReach } from './window-reach.ts';
import { withStoredFacts } from './with-stored-facts.ts';

const hourS = 3600;
const dayKey = (epochSeconds: number) => new Date(epochSeconds * 1000).toISOString().slice(0, 10);

/**
 * One pass over one device, in the one unit of the caller. It takes the dirty rows of the most
 * urgent kind (live, repair, backfill; newest first) that belong together (`pickGroup`, at most
 * `limit` rows are looked at) and works out one window of their hours: at most 36 hours and 60,000
 * points, grown to whole segments, the hours before it queued again as a dirty row. It runs the
 * pipeline over the window (its moves are mapped onto the tiles the map import brought, a piece
 * of the plan at a time), replaces the processed hours of the window and the segments that start in it, cuts the stored segments that run across its edges, archives the
 * rows it took and writes the device's state. A dirty row written after it took its own stays for
 * the next pass; while rows remain it arms the next pass.
 */
export function* runPass(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  limit = frameLimit,
  maxPoints = defaultProcessingConfig.passes.maxPoints,
): Gen<{ events: Draft[]; effects: EffectDraft[]; counts: PassCounts }> {
  const device = yield* ctx.load.devices.device.byId(deviceId);
  const dirty = yield* ctx.load.processing.dirtyRange.many({ where: { deviceId }, limit });
  if (device === undefined || dirty.length === 0)
    return { events: [], effects: [], counts: noPass };
  const owner = { personId: device.personId, deviceId };
  const writes = ctx.write.processing;
  const group = pickGroup(dirty);

  const asked = hoursBetween(group.from, Math.max(group.from, group.to));
  const { core, older, hours } = yield* chooseCore(ctx, deviceId, asked, maxPoints);
  const coreFrom = hourStart(core[0] as string);
  const coreTo = hourStart(core.at(-1) as string) + hourS;
  const { rows: dayRows, segments: stored } = yield* loadStored(
    ctx,
    deviceId,
    coreFrom,
    coreTo + windowReach,
  );
  const grown = yield* growWindow(ctx, deviceId, stored, core, hours, older === 0, maxPoints);
  const keys = grown.keys;
  const from = hourStart(keys[0] as string);
  const to = hourStart(keys.at(-1) as string) + hourS;
  const records = recordsOf(grown.hours);

  const found = yield* overridesOf(ctx, deviceId, from, to);
  const overrides = withStoredFacts(found, stored, from);
  const toggles = overrides.filter((override) => override.kind === 'toggle');
  const before = stored.filter((segment) => segment.startT < from).at(-1);
  // Where a stop that runs on into the window was at the window's start, for a toggle set in it.
  const stayEnd =
    before?.kind === 'stop' && before.endT > from && toggles.length > 0
      ? (yield* keptPoints(
          ctx,
          deviceId,
          Math.max(before.startT, from - 2 * hourS),
          ownEnd(before, from - 1),
        )).at(-1)
      : undefined;
  const stayBefore =
    toggles.length === 0
      ? null
      : stayBeforeOf(
          stored,
          from,
          Math.min(...toggles.map((toggle) => toggle.from)),
          stayEnd && { lat: stayEnd.latAvg, lon: stayEnd.lonAvg },
        );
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
      stayBefore,
    },
    defaultProcessingConfig,
  );
  const wanted = rowsOfResult(result, deviceId);

  // The stored segments: those that start in the window go, those that run across its edges are
  // cut there, and the window's own come in.
  const cut = function* (segment: StoredSegment, side: 'head' | 'tail') {
    const at = side === 'head' ? from : to;
    const span =
      side === 'head'
        ? [segment.startT, ownEnd(segment, at - 1)]
        : [at, ownEnd(segment, segment.endT)];
    const points = yield* keptPoints(ctx, deviceId, span[0] as number, span[1] as number);
    return cutPiece(segment, side, at, deviceId, points);
  };
  const byStart = new Map<number, StoredSegment>();
  for (const segment of stored)
    if (segment.startT < from || segment.startT >= to) byStart.set(segment.startT, segment);
  for (const segment of stored) {
    if (segment.startT < from && segment.endT > from) {
      const piece = yield* cut(segment, 'head');
      byStart.set(piece.startT, piece);
    }
    if (segment.startT < to && segment.endT > to) {
      const piece = yield* cut(segment, 'tail');
      byStart.set(piece.startT, piece);
    }
  }
  for (const segment of wanted.segments) byStart.set(segment.startT, segment);
  const byDay = new Map<string, StoredSegment[]>();
  for (const segment of [...byStart.values()].sort((a, b) => a.startT - b.startT)) {
    const day = dayKey(segment.startT);
    byDay.set(day, [...(byDay.get(day) ?? []), segment]);
  }

  const { processedHour } = ctx.load.processing;
  const [hoursStored, state] = yield* ctx.all([
    ctx.all(
      chunksOf(keys, hoursPerLoad).map((hour) =>
        processedHour.many({ where: { deviceId, hour: { in: hour } }, limit: hoursPerLoad }),
      ),
    ),
    ctx.load.processing.processingState.byId(
      deviceId as string as Id<'processing.processingState'>,
    ),
  ]);

  const events: Draft[] = [];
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
  const storedDays = new Map(dayRows.map((row) => [row.day, row]));
  let daysWritten = 0;
  for (const day of new Set([...storedDays.keys(), ...byDay.keys()])) {
    const row = storedDays.get(day);
    const list = byDay.get(day);
    const content = list === undefined ? undefined : JSON.stringify(list);
    if (row === undefined && content !== undefined) {
      daysWritten += 1;
      events.push(
        writes.segmentDay.create({
          id: yield* randomRowId<'processing.segmentDay'>(ctx),
          ...owner,
          day,
          content,
        }),
      );
    } else if (row !== undefined && content === undefined) {
      daysWritten += 1;
      events.push(
        writes.segmentDay.update(row, { day: `x${row.id}`, content: '' }),
        writes.segmentDay.archive(row),
      );
    } else if (row !== undefined && content !== undefined && row.content !== content) {
      daysWritten += 1;
      events.push(writes.segmentDay.update(row, { content }));
    }
  }
  for (const row of group.taken) events.push(writes.dirtyRange.archive(row));
  const kind = (group.taken[0] as (typeof group.taken)[number]).kind;
  if (older > 0)
    events.push(
      writes.dirtyRange.create({
        id: yield* randomRowId<'processing.dirtyRange'>(ctx),
        personId: device.personId,
        deviceId,
        kind,
        rangeFrom: Temporal.Instant.fromEpochMilliseconds(group.from * 1000),
        rangeTo: Temporal.Instant.fromEpochMilliseconds((coreFrom - 1) * 1000),
      }),
    );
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
  const more = older > 0 || dirty.length > group.taken.length || dirty.length === limit;
  return {
    events,
    effects: more ? [armPass(deviceId, now, undefined)] : [],
    counts: {
      dirtyRows: group.taken.length,
      hoursRead: records.hours,
      points: records.points.length,
      hoursWritten: wanted.hours.size,
      daysWritten,
      segments: result.segments.length,
    },
  };
}
