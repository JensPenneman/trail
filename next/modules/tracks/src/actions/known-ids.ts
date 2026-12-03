import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { inChunk } from '../lib/in-chunk.ts';

/**
 * How many of up to 168 ids the tenant holds, as a person, a device, a removal, a request or a
 * delivery (run by an operator): the proof asks it of the real tenant for its own made-up ids.
 */
export const knownIds = defineQuery(tracksBase, {
  input: shape({ ids: field.list(field.string()) }),
  output: shape({ known: field.integer() }),
  principal: 'operator',
  *read(input, ctx) {
    if (input.ids.length > inChunk) throw errors.validation(`At most ${inChunk} ids.`);
    const ids = input.ids as unknown as Id<never>[];
    const counts = yield* ctx.all([
      ctx.load.people.person.count({ id: { in: ids as Id<'people.person'>[] } }),
      ctx.load.devices.device.count({ id: { in: ids as Id<'devices.device'>[] } }),
      ctx.load.tracks.deviceRemoval.count({ id: { in: ids as Id<'tracks.deviceRemoval'>[] } }),
      ctx.load.tracks.erasureRequest.count({ id: { in: ids as Id<'tracks.erasureRequest'>[] } }),
      ctx.load.tracks.mirrorDelivery.count({ id: { in: ids as Id<'tracks.mirrorDelivery'>[] } }),
    ]);
    return { known: counts.reduce((sum, count) => sum + count, 0) };
  },
});
