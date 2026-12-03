import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { liveRequests } from '../lib/live-requests.ts';

const perPage = 100;

/** An erasure production asked for: the person, and the command id the operator's `core.eraseSubject` is asked under. */
const dueRequest = shape({ personId: field.string(), commandId: field.string() });

/**
 * The erasures the pass owes (run by an operator), a page of 100 requests at a time by id: the
 * requests whose person row is live. The caller passes `next` back as `after` until it is absent;
 * a page may hold fewer than 100 when the others' persons are erased already.
 */
export const erasuresDue = defineQuery(tracksBase, {
  input: shape({ after: field.string({ minLength: 1 }).optional() }),
  output: shape({
    requests: field.list(field.json(dueRequest)),
    next: field.string().optional(),
  }),
  principal: 'operator',
  *read(input, ctx) {
    const page = yield* ctx.load.tracks.erasureRequest.many({
      ...(input.after === undefined
        ? {}
        : { where: { id: { gt: input.after as Id<'tracks.erasureRequest'> } } }),
      sort: [{ field: 'id', direction: 'asc' }],
      limit: perPage,
    });
    const last = page.at(-1);
    return {
      requests: (yield* liveRequests(ctx, page)).map((row) => ({
        personId: row.id,
        commandId: row.commandId,
      })),
      ...(page.length === perPage && last !== undefined ? { next: last.id } : {}),
    };
  },
});
