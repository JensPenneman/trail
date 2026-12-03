import { defineCommand, field, type Id, invoke, shape, system } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { byIds } from '../lib/by-ids.ts';
import { syncStateId } from '../lib/sync-state-id.ts';

/**
 * The second look at the devices the last sync created (run by an operator, after the sync's own
 * unit and before every pass): a removal production recorded while the sync ran was not in its
 * load, and a purge may have marked it done before the device was there. For each such device
 * the removal is marked not purged again and the device is hidden if it is live; then the list in
 * the sync's row is emptied. With an empty list it reads one row and writes nothing.
 */
export const recheckRemovals = defineCommand(tracksBase, {
  output: shape({ rechecked: field.integer() }),
  execution: 'sync',
  principal: 'operator',
  *decide(_input, ctx) {
    const state = yield* ctx.load.tracks.syncState.byId(syncStateId);
    const ids = state?.createdDeviceIds ?? [];
    if (state === undefined || ids.length === 0) return { events: [], result: { rechecked: 0 } };
    const removals = yield* byIds(ids as Id<'tracks.deviceRemoval'>[], (chunk) =>
      ctx.load.tracks.deviceRemoval.many({ where: { id: { in: chunk } }, limit: chunk.length }),
    );
    return {
      events: [
        ...removals
          .filter((removal) => removal.purged)
          .map((removal) => ctx.write.tracks.deviceRemoval.update(removal, { purged: false })),
        ctx.write.tracks.syncState.update(state, { createdDeviceIds: [] }),
      ],
      effects: removals.map((removal) =>
        invoke(
          'devices.removeDevice',
          { deviceId: removal.id as string as Id<'devices.device'> },
          { as: system('sync second look') },
        ),
      ),
      result: { rechecked: ids.length },
    };
  },
});
