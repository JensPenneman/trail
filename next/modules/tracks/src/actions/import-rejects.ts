import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { tracksBase } from '../base.ts';
import { alreadySeeded } from '../errors/already-seeded.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { randomRowId } from '../lib/random-row-id.ts';
import { refuseAfterImport } from '../lib/refuse-after-import.ts';
import { sortKeys } from '../lib/sort-keys.ts';

/**
 * Takes in rejects of the seed of one person, as a list in JSON of `{ deviceId, receivedAt, reason,
 * record }` (run by an operator, before the shadow is seeded). The record is kept as the ingest
 * keeps it; production's null becomes the text `null`.
 */
export const importRejects = defineCommand(tracksBase, {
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
      deviceId: string;
      receivedAt: string;
      reason: string;
      record: unknown;
    }[]) {
      events.push(
        ctx.write.tracks.reject.create({
          id: yield* randomRowId<'tracks.reject'>(ctx),
          personId: input.personId,
          deviceId: row.deviceId as Id<'devices.device'>,
          reason: row.reason,
          record: JSON.stringify(sortKeys(row.record)),
          receivedAt: Temporal.Instant.from(row.receivedAt),
        }),
      );
    }
    return events;
  },
});
