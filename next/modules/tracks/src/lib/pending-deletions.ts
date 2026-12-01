import type { DecideContext, Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { allPages } from './all-pages.ts';
import { pageSize } from './page-size.ts';

/** Every deletion of a device that is recorded and not yet done, whole pages by id. */
export function pendingDeletions(ctx: DecideContext<TracksBase>, deviceId: Id<'devices.device'>) {
  return allPages((after) =>
    ctx.load.tracks.rangeDeletion.many({
      where: {
        deviceId,
        done: false,
        ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.rangeDeletion'> } }),
      },
      sort: [{ field: 'id', direction: 'asc' }],
      limit: pageSize,
    }),
  );
}
