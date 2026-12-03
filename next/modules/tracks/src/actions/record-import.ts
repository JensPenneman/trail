import { defineCommand, field, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { alreadySeeded } from '../errors/already-seeded.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { importCounts } from '../lib/import-counts.ts';
import { refuseAfterImport } from '../lib/refuse-after-import.ts';
import { seedImportId } from '../lib/seed-import-id.ts';

/** Records that the whole export is in, with the snapshot's time and what the export counted (the import's last write; once). */
export const recordImport = defineCommand(tracksBase, {
  input: shape({ snapshotAt: field.instant(), counts: field.json(importCounts) }),
  errors: [alreadySeeded, importRecorded],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    yield* refuseAfterImport(ctx);
    return [ctx.write.tracks.seedImport.create({ id: seedImportId, ...input })];
  },
});
