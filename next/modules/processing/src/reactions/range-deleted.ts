import { defineReaction, type Id } from '@keelwerk/core';
import { processingBase } from '../base.ts';
import { noteRange } from '../lib/note-range.ts';

/** A range deleted from a device's hour rows marks the range dirty and arms the device's pass, in the delete's own unit. */
export const rangeDeleted = defineReaction(processingBase, {
  on: 'tracks.trackHour.rangeDeleted',
  timing: 'inline',
  *react(event, ctx) {
    const { deviceId, from, to } = event.data;
    // the event's data holds its instants as text
    return yield* noteRange(
      ctx,
      deviceId as Id<'devices.device'>,
      'live',
      Temporal.Instant.from(from),
      Temporal.Instant.from(to),
    );
  },
});
