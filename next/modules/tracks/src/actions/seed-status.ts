import { defineQuery, field, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { importCounts } from '../lib/import-counts.ts';
import { seedImportId } from '../lib/seed-import-id.ts';

/**
 * Where the import stands and what the tenant holds, as counts (run by an operator): the import's
 * record, if there is one, and the number of rows of the people, devices and each entity of tracks,
 * and of the day marks that are live (the days whose figures are still to be made).
 */
export const seedStatus = defineQuery(tracksBase, {
  output: shape({
    recordedAt: field.instant().optional(),
    recordedCounts: field.json(importCounts).optional(),
    persons: field.integer(),
    devices: field.integer(),
    hours: field.integer(),
    rejects: field.integer(),
    logEntries: field.integer(),
    dayMarks: field.integer(),
  }),
  principal: 'operator',
  *read(_input, ctx) {
    const [recorded, persons, devices, hours, rejects, logEntries, dayMarks] = yield* ctx.all([
      ctx.load.tracks.seedImport.byId(seedImportId),
      ctx.load.people.person.count({}),
      ctx.load.devices.device.count({}),
      ctx.load.tracks.trackHour.count({}),
      ctx.load.tracks.reject.count({}),
      ctx.load.tracks.logEntry.count({}),
      ctx.load.tracks.dayMark.count({}),
    ]);
    return {
      ...(recorded === undefined
        ? {}
        : { recordedAt: recorded.snapshotAt, recordedCounts: recorded.counts }),
      persons,
      devices,
      hours,
      rejects,
      logEntries,
      dayMarks,
    };
  },
});
