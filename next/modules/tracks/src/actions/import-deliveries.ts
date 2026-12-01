import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { alreadySeeded } from '../errors/already-seeded.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import type { mirrorKinds } from '../lib/mirror-kinds.ts';
import { refuseAfterImport } from '../lib/refuse-after-import.ts';

/**
 * Takes in the outbox rows of the snapshot (a list in JSON of `{ outboxId, kind }`, run by an
 * operator, before the shadow is seeded) as deliveries answered `seeded`: the changes the snapshot
 * already holds.
 */
export const importDeliveries = defineCommand(tracksBase, {
  input: shape({ rows: field.text({ maxLength: 1_048_576 }) }),
  errors: [alreadySeeded, importRecorded],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    yield* refuseAfterImport(ctx);
    return (
      JSON.parse(input.rows) as { outboxId: string; kind: (typeof mirrorKinds)[number] }[]
    ).map(({ outboxId, kind }) =>
      ctx.write.tracks.mirrorDelivery.create({
        id: outboxId as Id<'tracks.mirrorDelivery'>,
        kind,
        outcome: 'seeded',
        code: 'seeded',
        answerSha256: '',
      }),
    );
  },
});
