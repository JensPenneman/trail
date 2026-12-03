import { defineQuery, field, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { importCounts } from '../lib/import-counts.ts';
import { seedImportId } from '../lib/seed-import-id.ts';
import { seedStateId } from '../lib/seed-state-id.ts';
import { syncStateId } from '../lib/sync-state-id.ts';
import { syncSummary } from '../lib/sync-summary.ts';

/**
 * Where the seed stands and what the shadow holds, as counts (run by an operator): whether the
 * shadow is seeded and from which snapshot, the import's record, the number of rows of the people,
 * devices and every entity of tracks, and the last sync's row.
 */
export const seedStatus = defineQuery(tracksBase, {
  output: shape({
    seeded: field.boolean(),
    seededSnapshotAt: field.instant().optional(),
    recordedAt: field.instant().optional(),
    recordedCounts: field.json(importCounts).optional(),
    persons: field.integer(),
    devices: field.integer(),
    hours: field.integer(),
    rejects: field.integer(),
    logEntries: field.integer(),
    deliveries: field.integer(),
    rangeDeletions: field.integer(),
    removals: field.integer(),
    requests: field.integer(),
    sync: field.json(syncSummary).optional(),
  }),
  principal: 'operator',
  *read(_input, ctx) {
    const [
      seed,
      recorded,
      persons,
      devices,
      hours,
      rejects,
      logEntries,
      deliveries,
      ranges,
      removals,
      requests,
      sync,
    ] = yield* ctx.all([
      ctx.load.tracks.seedState.byId(seedStateId),
      ctx.load.tracks.seedImport.byId(seedImportId),
      ctx.load.people.person.count({}),
      ctx.load.devices.device.count({}),
      ctx.load.tracks.trackHour.count({}),
      ctx.load.tracks.reject.count({}),
      ctx.load.tracks.logEntry.count({}),
      ctx.load.tracks.mirrorDelivery.count({}),
      ctx.load.tracks.rangeDeletion.count({}),
      ctx.load.tracks.deviceRemoval.count({}),
      ctx.load.tracks.erasureRequest.count({}),
      ctx.load.tracks.syncState.byId(syncStateId),
    ]);
    return {
      seeded: seed !== undefined,
      ...(seed === undefined ? {} : { seededSnapshotAt: seed.snapshotAt }),
      ...(recorded === undefined
        ? {}
        : { recordedAt: recorded.snapshotAt, recordedCounts: recorded.counts }),
      persons,
      devices,
      hours,
      rejects,
      logEntries,
      deliveries,
      rangeDeletions: ranges,
      removals,
      requests,
      ...(sync === undefined
        ? {}
        : {
            sync: {
              readAt: sync.readAt,
              at: sync.at,
              created: sync.created,
              updated: sync.updated,
              unchanged: sync.unchanged,
              skippedRemoved: sync.skippedRemoved,
              skippedErased: sync.skippedErased,
              mismatched: sync.mismatched,
              refused: sync.refused,
              pendingDevices: sync.createdDeviceIds.length,
            },
          }),
    };
  },
});
