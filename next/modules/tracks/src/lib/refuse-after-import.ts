import type { DecideContext, Gen } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { alreadySeeded } from '../errors/already-seeded.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { seedImportId } from './seed-import-id.ts';
import { seedStateId } from './seed-state-id.ts';

/** The first step of every import command: nothing is imported once the shadow is seeded, or once the import is recorded. */
export function* refuseAfterImport(ctx: DecideContext<TracksBase>): Gen<void> {
  const [seeded, recorded] = yield* ctx.all([
    ctx.load.tracks.seedState.exists({ id: seedStateId }),
    ctx.load.tracks.seedImport.exists({ id: seedImportId }),
  ]);
  if (seeded) throw alreadySeeded();
  if (recorded) throw importRecorded();
}
