import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import type { HourContent } from '../lib/hour-content.ts';
import { isEmptyContent } from '../lib/is-empty-content.ts';
import { passedContent } from '../lib/passed-content.ts';
import { pendingDeletions } from '../lib/pending-deletions.ts';

const rowsPerCall = 24;

/**
 * Carries out the recorded deletions of range, a few hour rows per call (run by an operator). Without
 * `deviceId` it picks a device with a pending deletion and fixes `through`, its count of deletions
 * (counted before any pending deletion is read); it answers where the scan goes on, and the caller
 * passes the answer back until it holds no `deviceId`. A call with one scans the next 24 live hour
 * rows of the device after `after`: records a pending deletion hides are removed, the mark of a
 * changed row becomes max(its mark, `through`), a row left empty is overwritten and archived. The page
 * that is short ends the scan: the deletions up to `through` are done and their ranges cleared; one
 * recorded meanwhile stays pending. Every write is built from the row loaded in the call, so a
 * concurrent upload into the same row fails one of the two units on the row's version, and the
 * retry ends equal.
 */
export const applyRangeDeletions = defineCommand(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device').optional(),
    through: field.integer({ min: 0 }).optional(),
    after: field.string({ minLength: 1 }).optional(),
  }),
  output: shape({
    deviceId: field.ref(devices, 'device').optional(),
    through: field.integer({ min: 0 }).optional(),
    after: field.string({ minLength: 1 }).optional(),
  }),
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const { deviceId, through, after } = input;
    if (deviceId === undefined || through === undefined) {
      const [first] = yield* ctx.load.tracks.rangeDeletion.many({
        where: { done: false },
        sort: [{ field: 'createdAt', direction: 'asc' }],
        limit: 1,
      });
      if (first === undefined) return { events: [], result: {} };
      const count = yield* ctx.load.tracks.rangeDeletion.count({ deviceId: first.deviceId });
      return { events: [], result: { deviceId: first.deviceId, through: count } };
    }
    const pending = yield* pendingDeletions(ctx, deviceId);
    if (pending.length === 0) return { events: [], result: {} };
    const rows = yield* ctx.load.tracks.trackHour.many({
      where: {
        deviceId,
        ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.trackHour'> } }),
      },
      sort: [{ field: 'id', direction: 'asc' }],
      limit: rowsPerCall,
    });
    const { trackHour, rangeDeletion } = ctx.write.tracks;
    const events = rows.flatMap((row) => {
      const content = passedContent(JSON.parse(row.content) as HourContent, pending, through);
      if (content === null) return [];
      return isEmptyContent(content)
        ? [trackHour.update(row, { hour: `x${row.id}`, content: '' }), trackHour.archive(row)]
        : [trackHour.update(row, { content: JSON.stringify(content) })];
    });
    const last = rows.at(-1);
    if (rows.length === rowsPerCall && last !== undefined) {
      return { events, result: { deviceId, through, after: last.id } };
    }
    return {
      events: [
        ...events,
        ...pending
          .filter(({ n }) => n <= through)
          .map((row) => rangeDeletion.update(row, { done: true, rangeFrom: '', rangeTo: '' })),
      ],
      result: {},
    };
  },
});
