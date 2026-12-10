import {
  defineQuery,
  errors,
  field,
  type Gen,
  type Id,
  type ReadContext,
  shape,
} from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { personOf } from '@trail-next/module-devices/person-of';
import { type TracksBase, tracksBase } from '../base.ts';
import { contentOf } from '../lib/content-of.ts';
import { hourKeysBetween } from '../lib/hour-keys-between.ts';
import { isoOf } from '../lib/iso-of.ts';
import { numberOrNull } from '../lib/number-or-null.ts';
import { recordWindow } from '../lib/overland/record-window.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';
import { readHours } from '../lib/read-hours.ts';

/** The local days asked for per load of day statistics. */
const datesPerLoad = 168;
const dayMs = 86_400_000;

/** The part of a day row this query reads. */
interface DayRow {
  readonly date: string;
  readonly firstAt: Temporal.Instant;
  readonly lastAt: Temporal.Instant;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * The day rows of a device from the local day `first` to `last` (both included), in turns, oldest
 * first; `visit` answers true when it has all it needs. A day without positions has no row, so a
 * range of years reads only the days that have some.
 */
function* daysWithRows(
  ctx: ReadContext<TracksBase>,
  deviceId: Id<'devices.device'>,
  first: string,
  last: string,
  visit: (row: DayRow) => boolean,
): Gen<void> {
  let day = Temporal.PlainDate.from(first);
  const end = Temporal.PlainDate.from(last);
  while (Temporal.PlainDate.compare(day, end) <= 0) {
    const chunk: string[] = [];
    while (chunk.length < datesPerLoad && Temporal.PlainDate.compare(day, end) <= 0) {
      chunk.push(day.toString());
      day = day.add({ days: 1 });
    }
    const rows = yield* ctx.load.tracks.dayStat.many({
      where: { deviceId, date: { in: chunk } },
      limit: chunk.length,
    });
    for (const row of [...rows].sort((a, b) => Number(a.date > b.date) - Number(a.date < b.date))) {
      if (visit(row)) return;
    }
  }
}

/** The instant a local day starts at in a time zone. */
const startOfLocalDay = (date: string, timeZone: string): number =>
  Temporal.PlainDate.from(date).toZonedDateTime({ timeZone }).epochMilliseconds;

/**
 * The points of one of the signed-in person's devices, for the export, in two modes.
 *
 * Without `after` it answers the recorded span of the device inside `[from, to)`: `spanFrom` and
 * `spanTo` are the starts of the first and of the day after the last local day with a row (absent
 * when there is none), and `items` is empty. With `after` it answers one page: the points at or
 * after the later of `from` and `after` and before the end of their UTC day (one day of hour rows
 * is read, never more), oldest first, in the contract's point shape, and `nextAfter` where the
 * next page starts when `to` is not reached yet. A page of a day without a row is empty, and the
 * days of the range that have no row are not read at all.
 */
export const exportPoints = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.instant(),
    to: field.instant(),
    after: field.instant().optional(),
  }),
  output: shape({
    spanFrom: field.string().optional(),
    spanTo: field.string().optional(),
    items: field.text(),
    nextAfter: field.string().optional(),
  }),
  principal: 'user',
  *read(input, ctx) {
    if (input.to.epochMilliseconds <= input.from.epochMilliseconds) {
      throw errors.validation('The range is empty.');
    }
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const person = yield* personOf(ctx, ctx.principal.subject);
    if (person === undefined) throw errors.not_found('No such device.');
    const { timeZone } = person;
    // Points exist only where the ingest accepts records: the range is clamped before any lookup.
    const { fromMs, toMs } = recordWindow(
      input.from.epochMilliseconds,
      input.to.epochMilliseconds,
      ctx.clock.now().epochMilliseconds,
    );
    if (toMs <= fromMs) return { items: '[]' };
    const lastDay = Temporal.Instant.fromEpochMilliseconds(toMs - 1).toZonedDateTimeISO(timeZone);

    if (input.after === undefined) {
      const bounds: { first?: DayRow; last?: DayRow } = {};
      yield* daysWithRows(
        ctx,
        deviceId,
        Temporal.Instant.fromEpochMilliseconds(fromMs)
          .toZonedDateTimeISO(timeZone)
          .toPlainDate()
          .toString(),
        lastDay.toPlainDate().toString(),
        (row) => {
          bounds.first ??= row;
          bounds.last = row;
          return false;
        },
      );
      const { first, last } = bounds;
      if (first === undefined || last === undefined) return { items: '[]' };
      return {
        items: '[]',
        spanFrom: isoOf(startOfLocalDay(first.date, timeZone)),
        spanTo: isoOf(
          startOfLocalDay(Temporal.PlainDate.from(last.date).add({ days: 1 }).toString(), timeZone),
        ),
      };
    }

    const startMs = Math.max(fromMs, input.after.epochMilliseconds);
    if (startMs >= toMs) return { items: '[]' };
    const hit: { row?: DayRow } = {};
    yield* daysWithRows(
      ctx,
      deviceId,
      Temporal.Instant.fromEpochMilliseconds(startMs)
        .toZonedDateTimeISO(timeZone)
        .toPlainDate()
        .toString(),
      lastDay.toPlainDate().toString(),
      (row) => {
        if (row.firstAt.epochMilliseconds >= toMs) return true;
        if (row.lastAt.epochMilliseconds < startMs) return false;
        hit.row = row;
        return true;
      },
    );
    const row = hit.row;
    if (row === undefined) return { items: '[]' };
    // The UTC day of the first point this page may hold: the day has no leap (UTC), so a floor does.
    const dayStartMs = Math.floor(Math.max(startMs, row.firstAt.epochMilliseconds) / dayMs) * dayMs;
    const dayEndMs = Math.min(toMs, dayStartMs + dayMs);
    const keys = hourKeysBetween(
      Temporal.Instant.fromEpochMilliseconds(dayStartMs),
      Temporal.Instant.fromEpochMilliseconds(dayEndMs),
    );
    const found: { at: number; point: Record<string, unknown> }[] = [];
    yield* readHours(ctx, deviceId, keys, (hour) => {
      for (const position of contentOf(hour).positions) {
        const at = Date.parse(String(position.recordedAt));
        if (at < startMs || at >= dayEndMs) continue;
        // A position without a number for its place is no point of the export.
        const lat = numberOrNull(position.lat);
        const lon = numberOrNull(position.lon);
        if (lat === null || lon === null) continue;
        found.push({
          at,
          point: {
            recordedAt: isoOf(at),
            lat,
            lon,
            altitude: numberOrNull(position.altitude),
            speed: numberOrNull(position.speed),
            course: numberOrNull(position.course),
            horizontalAccuracy: numberOrNull(position.horizontalAccuracy),
            verticalAccuracy: numberOrNull(position.verticalAccuracy),
            speedAccuracy: numberOrNull(position.speedAccuracy),
            courseAccuracy: numberOrNull(position.courseAccuracy),
            motion: Array.isArray(position.motion) ? position.motion : [],
            batteryLevel: numberOrNull(position.batteryLevel),
            batteryState: text(position.batteryState),
            wifi: text(position.wifi),
            extra: position.extra ?? null,
          },
        });
      }
      return false;
    });
    found.sort((a, b) => a.at - b.at);
    return {
      items: JSON.stringify(found.map((item) => item.point)),
      ...(dayEndMs < toMs ? { nextAfter: isoOf(dayEndMs) } : {}),
    };
  },
});
