import { defineReaction, type Id } from '@keelwerk/core';
import { processingBase } from '../base.ts';
import { noteRange } from '../lib/note-range.ts';

/** An upload marks the range of its records dirty and arms the device's pass, in the upload's own unit. */
export const uploaded = defineReaction(processingBase, {
  on: 'tracks.logEntry.uploaded',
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
