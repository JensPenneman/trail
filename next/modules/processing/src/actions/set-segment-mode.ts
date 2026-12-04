import { type Draft, defineCommand, field, shape } from '@keelwerk/core';
import { processingBase } from '../base.ts';
import { moveNotOver } from '../errors/move-not-over.ts';
import { noSuchSegment } from '../errors/no-such-segment.ts';
import { stopHasNoMode } from '../errors/stop-has-no-mode.ts';
import { assertMoveOver } from '../lib/assert-move-over.ts';
import { chosenModes } from '../lib/chosen-modes.ts';
import { findSegment } from '../lib/find-segment.ts';
import { monthOf } from '../lib/month-of.ts';
import { noteRange } from '../lib/note-range.ts';
import { settingOf } from '../lib/override-rows.ts';
import { randomRowId } from '../lib/random-row-id.ts';
import { segmentView } from '../lib/segment-view.ts';

/**
 * Sets the mode of one move of the signed-in person (docs/architecture.md §17.5): a `segment`
 * correction for its span, written together with the dirty range that has the next pass apply it
 * (at once and again whenever the window is worked out). The answer shows the segment as it will be.
 * The mode it already has from such a correction changes nothing; a correction of the same span is
 * replaced; a stop has no mode, and a move still under way cannot be set.
 */
export const setSegmentMode = defineCommand(processingBase, {
  input: shape({ segmentId: field.string({ maxLength: 36 }), mode: field.enum(chosenModes) }),
  output: shape({ deviceId: field.string(), segment: field.text() }),
  errors: [noSuchSegment, stopHasNoMode, moveNotOver],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const found = yield* findSegment(ctx, ctx.principal.subject, input.segmentId);
    const { segment, deviceId } = found;
    if (segment.kind === 'stop') throw stopHasNoMode();
    yield* assertMoveOver(ctx, deviceId, segment, found.stored);
    const shown = { ...segment, modeUser: input.mode };
    const result = { deviceId, segment: JSON.stringify(segmentView(shown, deviceId)) };
    const open = yield* settingOf(ctx, deviceId, segment);
    if (segment.modeUser === input.mode && open.some((row) => row.mode === input.mode))
      return { events: [], effects: [], result };
    const now = ctx.clock.now();
    const events: Draft[] = open.map((row) =>
      ctx.write.processing.modeOverride.update(row, { revokedAt: now }),
    );
    events.push(
      ctx.write.processing.modeOverride.create({
        id: yield* randomRowId<'processing.modeOverride'>(ctx),
        personId: found.person.id,
        deviceId,
        month: monthOf(segment.startT),
        kind: 'segment',
        fromAt: Temporal.Instant.fromEpochMilliseconds(segment.startT * 1000),
        toAt: Temporal.Instant.fromEpochMilliseconds(segment.endT * 1000),
        mode: input.mode,
        source: 'ui',
        madeAt: now,
      }),
    );
    const dirty = yield* noteRange(
      ctx,
      deviceId,
      'repair',
      Temporal.Instant.fromEpochMilliseconds(segment.startT * 1000),
      Temporal.Instant.fromEpochMilliseconds(segment.endT * 1000),
    );
    return { events: [...events, ...dirty.events], effects: dirty.effects, result };
  },
});
