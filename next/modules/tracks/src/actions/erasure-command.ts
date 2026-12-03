import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';

/**
 * The command id of the erasure production asked for one person (run by an operator), found by the
 * person's id, whether the person is live or already erased: the request row stays. The proof reads
 * it after its message is posted, when the duties worker may have carried the erasure out already
 * (`erasuresDue` lists live persons only). Absent when production asked for no erasure of the person.
 */
export const erasureCommand = defineQuery(tracksBase, {
  input: shape({ personId: field.string({ minLength: 1 }) }),
  output: shape({ commandId: field.string().optional() }),
  principal: 'operator',
  *read(input, ctx) {
    const [request] = yield* ctx.load.tracks.erasureRequest.many({
      where: { id: { in: [input.personId as Id<'tracks.erasureRequest'>] } },
      limit: 1,
    });
    return request === undefined ? {} : { commandId: request.commandId };
  },
});
