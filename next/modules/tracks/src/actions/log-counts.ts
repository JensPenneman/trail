import { defineQuery, errors, field, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { type SevenCounts, sevenCounts } from '../lib/seven-counts.ts';

/** The most ids one call takes: the comparer's batch, far below the framework's cut. */
const mostIds = 168;

const answer = shape({
  sourceLogId: field.integer(),
  counts: field.json(sevenCounts).optional(),
});

/**
 * The seven counts of the log entries under production's log ids (run by an operator), one answer
 * per id asked, in the order asked: the counts, or none for an id the shadow holds no entry for
 * (never stored, or destroyed with its device). At most 168 ids.
 */
export const logCounts = defineQuery(tracksBase, {
  input: shape({ sourceLogIds: field.list(field.integer({ wide: true })) }),
  output: shape({ entries: field.list(field.json(answer)) }),
  principal: 'operator',
  *read(input, ctx) {
    if (input.sourceLogIds.length > mostIds) throw errors.validation('Too many log ids.');
    const rows = yield* ctx.load.tracks.logEntry.many({
      where: { sourceLogId: { in: [...input.sourceLogIds] } },
      limit: mostIds,
    });
    const held = new Map(
      rows.map((row) => [row.sourceLogId, JSON.parse(row.counts) as SevenCounts]),
    );
    return {
      entries: input.sourceLogIds.map((id) => {
        const counts = held.get(id);
        return { sourceLogId: Number(id), ...(counts === undefined ? {} : { counts }) };
      }),
    };
  },
});
