import { randomUUID } from 'node:crypto';
import { type Clock, liveTimersOf } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';
import { signedOut } from '../routes/signed-out.ts';
import { eventStream } from './event-stream.ts';

/** The module-auth resolver of a browser's session: the stream is for a signed-in browser alone. */
const sessionResolver = 'auth.session';

/**
 * `GET /api/events`: the stream the dashboard keeps open while signed in. Keelwerk 0.3.0 lets no
 * decision publish to a topic, so this stream carries no changes (no `ingest`, `device`, `segments`
 * or `days`): `hello` on every connection and `resync` on a reconnection, which makes the page
 * refetch what it shows. The host holds the slot of the caller's stream (its bounds), ends it when
 * the session ends or after its longest life, and stops it at shutdown.
 */
export const eventsRoute = (clock: Clock): Route => {
  const timers = liveTimersOf(clock);
  const bootId = randomUUID();
  return async ({ request, ctx, invoke }) => {
    if (request.method !== 'GET') {
      throw new ApiError(405, 'method_not_allowed', 'Method not allowed', {
        headers: { allow: 'GET' },
      });
    }
    const { principal } = ctx.session;
    if (principal.kind !== 'user' || principal.via !== sessionResolver) throw signedOut;
    await invoke('people.me', {}, { 'people.no_person': signedOut });
    const resumed =
      (new URL(request.url).searchParams.get('after') ?? '') !== '' ||
      request.headers.has('last-event-id');
    return new Response(
      eventStream({
        clock,
        sleepUntil: timers.sleepUntil,
        signal: ctx.signal,
        bootId,
        resumed,
      }),
      {
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        },
      },
    );
  };
};
