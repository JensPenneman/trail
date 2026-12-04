import { defineCommand, field, shape } from '@keelwerk/core';
import { processingBase } from '../base.ts';
import { moveNotOver } from '../errors/move-not-over.ts';
import { noSuchSegment } from '../errors/no-such-segment.ts';
import { assertMoveOver } from '../lib/assert-move-over.ts';
import { findSegment } from '../lib/find-segment.ts';
import { noteRange } from '../lib/note-range.ts';
import { settingOf } from '../lib/override-rows.ts';
import { segmentView } from '../lib/segment-view.ts';

/**
 * Resets a move of the signed-in person to the inferred mode (docs/architecture.md §17.5): the
 * correction that set it is revoked (a quick toggle with it, for all the moves it covered; it stays
 * as a record, and a pass never reads it again), and the span is queued for a pass in the same unit.
 * Without a correction and with no mode of the owner shown nothing changes. A move still under way
 * cannot be reset.
 */
export const clearSegmentMode = defineCommand(processingBase, {
  input: shape({ segmentId: field.string({ maxLength: 36 }) }),
  output: shape({ deviceId: field.string(), segment: field.text() }),
  errors: [noSuchSegment, moveNotOver],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const found = yield* findSegment(ctx, ctx.principal.subject, input.segmentId);
    const { segment, deviceId } = found;
    yield* assertMoveOver(ctx, deviceId, segment, found.stored);
    const shown = { ...segment, modeUser: null };
    const result = { deviceId, segment: JSON.stringify(segmentView(shown, deviceId)) };
    const open = yield* settingOf(ctx, deviceId, segment);
    if (segment.modeUser === null && open.length === 0) return { events: [], effects: [], result };
    const now = ctx.clock.now();
    const spans = open.map((row) => [
      row.fromAt.epochMilliseconds,
      row.toAt?.epochMilliseconds ?? Math.max(now.epochMilliseconds, segment.endT * 1000),
    ]);
    const [from, to] = [
      Math.min(segment.startT * 1000, ...spans.map((span) => span[0] as number)),
      Math.max(segment.endT * 1000, ...spans.map((span) => span[1] as number)),
    ];
    const dirty = yield* noteRange(
      ctx,
      deviceId,
      'repair',
      Temporal.Instant.fromEpochMilliseconds(from),
      Temporal.Instant.fromEpochMilliseconds(to),
    );
    return {
      events: [
        ...open.map((row) => ctx.write.processing.modeOverride.update(row, { revokedAt: now })),
        ...dirty.events,
      ],
      effects: dirty.effects,
      result,
    };
  },
});
