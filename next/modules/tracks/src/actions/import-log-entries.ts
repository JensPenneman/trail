import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { tracksBase } from '../base.ts';
import { alreadySeeded } from '../errors/already-seeded.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { randomRowId } from '../lib/random-row-id.ts';
import { refuseAfterImport } from '../lib/refuse-after-import.ts';
import { utcDayOf } from '../lib/utc-day-of.ts';

/**
 * Takes in ingest log entries of the seed of one person, as a list in JSON of `{ sourceLogId,
 * deviceId, receivedAt, counts }` (run by an operator, before the shadow is seeded), under
 * production's log ids.
 */
export const importLogEntries = defineCommand(tracksBase, {
  input: shape({
    personId: field.ref(people, 'person'),
    rows: field.text({ maxLength: 16_777_216 }).personal({ subject: 'personId' }),
  }),
  errors: [alreadySeeded, importRecorded],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    yield* refuseAfterImport(ctx);
    const events = [];
    for (const row of JSON.parse(input.rows) as {
      sourceLogId: number;
      deviceId: string;
      receivedAt: string;
      counts: unknown;
    }[]) {
      events.push(
        ctx.write.tracks.logEntry.create({
          id: yield* randomRowId<'tracks.logEntry'>(ctx),
          personId: input.personId,
          deviceId: row.deviceId as Id<'devices.device'>,
          sourceLogId: BigInt(row.sourceLogId),
          receivedAt: Temporal.Instant.from(row.receivedAt),
          day: utcDayOf(Temporal.Instant.from(row.receivedAt)),
          counts: JSON.stringify(row.counts),
        }),
      );
    }
    return events;
  },
});
