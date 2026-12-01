import type { DecideContext, Gen } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import type { Decided } from './decided.ts';
import { deleteDevice } from './delete-device.ts';
import { deleteRange } from './delete-range.ts';
import { erasePerson } from './erase-person.ts';
import { ingestUpload } from './ingest-upload.ts';
import type { MirrorChange } from './mirror-change.ts';

/** Decides one change by its kind; `hasMembersOfKind` already made sure it has the members its kind needs. */
export function* decideChange(ctx: DecideContext<TracksBase>, change: MirrorChange): Gen<Decided> {
  switch (change.kind) {
    case 'ingest':
      return yield* ingestUpload(ctx, change);
    case 'delete_range':
      return yield* deleteRange(ctx, change);
    case 'delete_device':
      return yield* deleteDevice(ctx, change);
    case 'erase_person':
      return yield* erasePerson(ctx, change);
  }
}
