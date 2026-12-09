import { z } from 'zod';
import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { requireBrowserCall } from '../routes/require-browser-call.ts';

/** The most calls one request makes: a call deletes one local day with data, so a request reaches this far. */
const mostCallsPerRequest = 400;

const dayMs = 86_400_000;
/** The longest range one request may delete (the contract's own limit). */
const maxRangeDays = 36_600;

/** `POST /api/locations/delete` (the contract's request: a device and a range of instants, `to` after `from`). */
const deleteBody = z
  .object({ deviceId: z.uuid(), from: z.iso.datetime(), to: z.iso.datetime() })
  .refine((range) => Date.parse(range.to) > Date.parse(range.from), {
    message: '`to` must be after `from`',
    path: ['to'],
  })
  .refine((range) => Date.parse(range.to) - Date.parse(range.from) <= maxRangeDays * dayMs, {
    message: `The range can span at most ${maxRangeDays} days`,
    path: ['to'],
  });

/**
 * `POST /api/locations/delete`, for a browser session only: the range is deleted one local day with
 * data per call of `tracks.deleteRange`, each call starting where the last one ended, and the
 * deleted counts summed (`{ deleted }`). A call that fails after others succeeded answers that
 * failure's status and code, with the count so far in the message and `fields.from` where the next
 * request has to start; so does a request that reaches its call limit (409 conflict). The same
 * request again deletes what is left. No call is made once the client has gone.
 */
export const deleteRangeRoute: Route = async (call) => {
  requireBrowserCall(call);
  const request = parseBody(deleteBody, call.body);
  let deleted = 0;
  let next: string | undefined;
  let calls = 0;
  try {
    while (calls < mostCallsPerRequest && !call.ctx.signal.aborted) {
      calls += 1;
      const answer = (await call.invoke('tracks.deleteRange', {
        deviceId: request.deviceId,
        from: Temporal.Instant.from(request.from),
        to: Temporal.Instant.from(request.to),
        ...(next === undefined ? {} : { after: Temporal.Instant.from(next) }),
      })) as { deleted: number; nextAfter?: string };
      deleted += answer.deleted;
      next = answer.nextAfter;
      if (next === undefined) return Response.json({ deleted });
    }
  } catch (error) {
    // a failure of the first call is the caller's own answer: it passes on unchanged
    if (!(error instanceof ApiError) || calls === 1) throw error;
    throw new ApiError(
      error.status,
      error.code,
      `Deleted ${deleted} records before this failed. Run the same delete again to continue.`,
      { fields: { from: [next ?? request.from] } },
    );
  }
  throw new ApiError(
    409,
    'conflict',
    `Deleted ${deleted} records; the range is not finished. Run the same delete again to continue.`,
    { fields: { from: [next ?? request.from] } },
  );
};
