import {
  type Draft,
  defineCommand,
  type EffectDraft,
  errors,
  field,
  type Id,
  invoke,
  shape,
  system,
} from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { personOf } from '@trail-next/module-devices/person-of';
import { tracksBase } from '../base.ts';
import { armDays } from '../lib/arm-days.ts';
import { contentOf } from '../lib/content-of.ts';
import { dayRange } from '../lib/day-range.ts';
import { firstDayWithData } from '../lib/first-day-with-data.ts';
import type { HourContent, Stored } from '../lib/hour-content.ts';
import { hourKeysBetween } from '../lib/hour-keys-between.ts';
import { keyTimeOf } from '../lib/key-time-of.ts';
import { localDateOf } from '../lib/local-date-of.ts';
import { markDays } from '../lib/mark-days.ts';
import { markedDates } from '../lib/marked-dates.ts';
import { recordWindow } from '../lib/overland/record-window.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';
import { rangeReadings } from '../lib/range-readings.ts';

const instantOf = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms);
/** How many records an hour holds in all its lists. */
const recordsOf = (content: HourContent): number =>
  content.positions.length + content.visits.length + content.trips.length + content.events.length;
/** The hour rows one load asks for: a day of hours is read in turns of this many keys. */
const hoursPerRead = 24;

/**
 * Deletes the records of one of the signed-in person's devices whose key time lies in the first
 * local day with data at or after `after` (else `from`) inside `[from, to)`, in one unit. The
 * range is clamped by the ingest's window. The day's hour rows are rewritten as loaded (an emptied
 * one is overwritten and archived), the day is marked for its statistics, the device's total and
 * cache follow in the effect `devices.recordRangeDelete`, and `rangeDeleted` is emitted on the
 * first row changed, so processing marks the range dirty. It answers the records removed and where
 * the next call starts (`nextAfter`, the day after this one) while the range reaches past this day.
 */
export const deleteRange = defineCommand(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.instant(),
    to: field.instant(),
    after: field.instant().optional(),
  }),
  output: shape({ deleted: field.integer(), nextAfter: field.string().optional() }),
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const person = yield* personOf(ctx, ctx.principal.subject);
    const device = yield* ctx.load.devices.device.byId(deviceId);
    if (person === undefined || device === undefined) throw errors.not_found('No such device.');
    const { timeZone } = person;
    const none = { events: [], effects: [], result: { deleted: 0 } };
    const window = recordWindow(
      input.from.epochMilliseconds,
      input.to.epochMilliseconds,
      ctx.clock.now().epochMilliseconds,
    );
    if (window.toMs <= window.fromMs) return none;
    const startMs = Math.max(input.after?.epochMilliseconds ?? window.fromMs, window.fromMs);
    const startDay = localDateOf(instantOf(startMs), timeZone);
    const lastDay = localDateOf(instantOf(window.toMs - 1), timeZone);
    const { dates: marked, since } = yield* markedDates(ctx, deviceId);
    const markedDay = [...marked].filter((date) => date >= startDay && date <= lastDay).sort()[0];
    const day = yield* firstDayWithData(ctx, deviceId, startDay, lastDay, markedDay);
    if (day === undefined) return none;

    const bounds = dayRange(day, timeZone);
    const partFrom = Math.max(bounds.from.epochMilliseconds, window.fromMs);
    const partTo = Math.min(bounds.to.epochMilliseconds, window.toMs);
    const nextAfter = bounds.to.epochMilliseconds < window.toMs ? bounds.to.toString() : undefined;
    const inPart = (record: Stored) => {
      const at = Date.parse(keyTimeOf(record));
      return at >= partFrom && at < partTo;
    };

    const { trackHour } = ctx.write.tracks;
    const events: Draft[] = [];
    let deleted = 0;
    let deletedPositions = 0;
    let announced = false;
    // The rows are loaded as they are stored, so that each rewrite carries the version it was read at.
    const keys = hourKeysBetween(instantOf(partFrom), instantOf(partTo));
    for (let at = 0; at < keys.length; at += hoursPerRead) {
      const chunk = keys.slice(at, at + hoursPerRead);
      const rows = yield* ctx.load.tracks.trackHour.many({
        where: { deviceId, hour: { in: chunk } },
        limit: chunk.length,
      });
      for (const row of rows) {
        const content = contentOf(row);
        const kept: HourContent = {
          positions: content.positions.filter((record) => !inPart(record)),
          visits: content.visits.filter((record) => !inPart(record)),
          trips: content.trips.filter((record) => !inPart(record)),
          events: content.events.filter((record) => !inPart(record)),
        };
        const left = recordsOf(kept);
        const gone = recordsOf(content) - left;
        if (gone === 0) continue;
        deleted += gone;
        deletedPositions += content.positions.length - kept.positions.length;
        events.push(
          left === 0
            ? trackHour.update(row, { hour: `x${row.id}`, content: '', positions: null })
            : trackHour.update(row, {
                content: JSON.stringify(kept),
                positions: kept.positions.length,
              }),
        );
        if (!announced) {
          announced = true;
          events.push(
            trackHour.rangeDeleted(row, {
              deviceId,
              from: instantOf(partFrom),
              to: instantOf(partTo),
            }),
          );
        }
        if (left === 0) events.push(trackHour.archive(row));
      }
    }

    const owner = { personId: device.personId, deviceId };
    events.push(...(yield* markDays(ctx, owner, marked.has(day) ? [] : [day])));
    const effects: EffectDraft[] = [armDays(deviceId, ctx.clock.now(), since)];
    if (deleted > 0) {
      effects.push(
        invoke(
          'devices.recordRangeDelete',
          {
            deviceId,
            personId: device.personId,
            from: instantOf(partFrom),
            to: instantOf(partTo),
            removed: deletedPositions,
            readings: yield* rangeReadings(ctx, deviceId, device.cache, partFrom, partTo),
          },
          { as: system('range deleted') },
        ),
      );
    }
    return {
      events,
      effects,
      result: { deleted, ...(nextAfter === undefined ? {} : { nextAfter }) },
    };
  },
});
