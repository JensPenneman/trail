import { defineCommand, field, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { seedStateId } from '../lib/seed-state-id.ts';

/** Records that the shadow holds the seed of production (the seed's last step, run by an operator); a second call changes nothing. */
export const markSeeded = defineCommand(tracksBase, {
  input: shape({ snapshotAt: field.instant() }),
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    if (yield* ctx.load.tracks.seedState.exists({ id: seedStateId })) return [];
    return [ctx.write.tracks.seedState.create({ id: seedStateId, snapshotAt: input.snapshotAt })];
  },
});
