import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { personOf } from '@trail-next/module-devices/person-of';
import { tracksBase } from '../base.ts';
import { allPages } from '../lib/all-pages.ts';

/** The days one load takes, and how far back the log is read: the retention of the log. */
const daysPerLoad = 3;
const horizonDays = 90;

const entry = shape({
  id: field.string(),
  receivedAt: field.string(),
  records: field.integer(),
  locations: field.integer(),
  duplicates: field.integer(),
  visits: field.integer(),
  trips: field.integer(),
  events: field.integer(),
  rejected: field.integer(),
  source: field.string().optional(),
  durationMs: field.integer().optional(),
  userAgent: field.string().optional(),
});

/** What the `counts` text of an entry holds: the seven counts, and where the upload puts them, the app, the duration and the caller. */
interface Counts {
  readonly records: number;
  readonly locations: number;
  readonly duplicates: number;
  readonly visits: number;
  readonly trips: number;
  readonly events: number;
  readonly rejected: number;
  readonly source?: string;
  readonly durationMs?: number;
  readonly userAgent?: string;
}

/**
 * The newest ingest log entries of one of the signed-in person's devices (1 to 200), loaded by the
 * UTC days of the device, newest days first, as far back as the log is kept. Another person's
 * device is an unknown one.
 */
export const ingestLog = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    limit: field.integer({ min: 1, max: 200 }),
  }),
  output: shape({ entries: field.list(field.json(entry)) }),
  principal: 'user',
  *read(input, ctx) {
    const person = yield* personOf(ctx, ctx.principal.subject);
    const device =
      person === undefined ? undefined : yield* ctx.load.devices.device.byId(input.deviceId);
    if (device === undefined || device.personId !== person?.id) {
      throw errors.not_found('No such device.');
    }
    const found: { id: string; receivedAt: Temporal.Instant; counts: Counts }[] = [];
    const today = ctx.clock.now().toZonedDateTimeISO('UTC').toPlainDate();
    for (let back = 0; back < horizonDays && found.length < input.limit; back += daysPerLoad) {
      const days = Array.from({ length: Math.min(daysPerLoad, horizonDays - back) }, (_, at) =>
        today.subtract({ days: back + at }).toString(),
      );
      const rows = yield* allPages((after) =>
        ctx.load.tracks.logEntry.many({
          where: {
            deviceId: input.deviceId as Id<'devices.device'>,
            day: { in: days },
            ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.logEntry'> } }),
          },
          sort: [{ field: 'id', direction: 'asc' }],
          limit: 200,
        }),
      );
      const chunk = rows.flatMap((row) =>
        row.receivedAt === undefined
          ? []
          : [
              {
                id: row.sourceLogId === undefined ? row.id : String(row.sourceLogId),
                receivedAt: row.receivedAt,
                counts: JSON.parse(row.counts) as Counts,
              },
            ],
      );
      chunk.sort(
        (a, b) =>
          Temporal.Instant.compare(b.receivedAt, a.receivedAt) ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      );
      found.push(...chunk);
    }
    return {
      entries: found.slice(0, input.limit).map(({ id, receivedAt, counts }) => ({
        id,
        receivedAt: receivedAt.toString(),
        records: counts.records,
        locations: counts.locations,
        duplicates: counts.duplicates,
        visits: counts.visits,
        trips: counts.trips,
        events: counts.events,
        rejected: counts.rejected,
        ...(counts.source === undefined ? {} : { source: counts.source }),
        ...(counts.durationMs === undefined ? {} : { durationMs: counts.durationMs }),
        ...(counts.userAgent === undefined ? {} : { userAgent: counts.userAgent }),
      })),
    };
  },
});
