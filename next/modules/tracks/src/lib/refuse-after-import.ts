import type { DecideContext, Gen } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { seedImportId } from './seed-import-id.ts';

/** The first step of every import command: nothing is imported once the import is recorded. */
export function* refuseAfterImport(ctx: DecideContext<TracksBase>): Gen<void> {
  if (yield* ctx.load.tracks.seedImport.exists({ id: seedImportId })) throw importRecorded();
}
