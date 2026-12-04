import { ApiError } from '../api-error.ts';
import { plainIds } from '../plain-ids.ts';
import type { Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { signedOut } from '../routes/signed-out.ts';
import { v1Requests } from '../v1-requests.ts';

type Call = Parameters<Route>[0];

/** The module-auth resolver of a browser's session: `/api/v1` answers a session alone for now. */
const sessionResolver = 'auth.session';
const noSegment = new ApiError(404, 'not_found', 'No such segment.');
const noDevice = new ApiError(404, 'not_found', 'No such device.');
const refusals = {
  // The reads of a device: another person's device and an unknown one are the same refusal.
  'core.not_found': noDevice,
  'processing.bad_cursor': new ApiError(400, 'validation_failed', 'The request is not valid.', {
    fields: { cursor: ['Not a cursor of this list'] },
  }),
  'processing.no_such_segment': noSegment,
  'processing.stop_has_no_mode': new ApiError(
    409,
    'conflict',
    'A stop has no transport mode; set the mode of a move.',
  ),
  'processing.move_not_over': new ApiError(
    409,
    'conflict',
    'This move is still under way: its mode can be set or reset once it is over, after a stop or 30 minutes without new points.',
  ),
};

/**
 * The transport routes of `/api/v1`: the timeline's segments, the tracks at their levels, the mode of
 * a move (set and reset) and the mode of a device. The branch answers a browser's session alone:
 * a request that carries a token is no session and is told to sign in. The chain before it keeps
 * the rules of the cookie (exact origin and same-site for what changes something, no cookie from
 * another site). Every route reaches the person's rows through the actions of `processing`, which
 * find the person from the session and answer another person's device or segment as an unknown one.
 */
export function v1Routes(): Routes {
  const run = async <O>(call: Call, action: string, input: unknown): Promise<O> => {
    const { principal } = call.ctx.session;
    if (
      call.ctx.carrier.token !== undefined ||
      principal.kind !== 'user' ||
      principal.via !== sessionResolver
    )
      throw signedOut;
    return (await call.invoke(action, input, refusals)) as O;
  };
  const queryOf = (call: Call) => Object.fromEntries(new URL(call.request.url).searchParams);
  /** The id in the path `/v1/<what>/<id>/mode`: as the framework takes it, or the 404 of an id that is none. */
  const idOf = (call: Call, missing: ApiError): string => {
    const id = plainIds.uuid(call.ctx.path.split('/')[3] ?? '');
    if (id === undefined) throw missing;
    return id;
  };
  /** The ids of the devices asked for, or every device of the person (a device that is not theirs is refused by the action). */
  const devicesOf = async (call: Call, asked: readonly string[] | undefined): Promise<string[]> => {
    if (asked !== undefined) return [...new Set(asked.map((id) => id.toLowerCase()))];
    const { devices } = await run<{ devices: readonly { id: string }[] }>(
      call,
      'devices.listDevices',
      {},
    );
    return devices.map((device) => device.id);
  };

  const segments: Route = async (call) => {
    const query = parseBody(v1Requests.segments, queryOf(call));
    const page = await run<{ items: string; nextCursor?: string; pending: boolean }>(
      call,
      'processing.timeline',
      {
        deviceIds: await devicesOf(call, query.devices),
        from: Temporal.Instant.from(query.from),
        to: Temporal.Instant.from(query.to),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        limit: query.limit,
      },
    );
    return Response.json({
      items: JSON.parse(page.items) as unknown,
      nextCursor: page.nextCursor ?? null,
      pending: page.pending,
    });
  };

  const tracks: Route = async (call) => {
    const query = parseBody(v1Requests.tracks, queryOf(call));
    const [from, to] = [Temporal.Instant.from(query.from), Temporal.Instant.from(query.to)];
    const wanted = query.values ?? [];
    const levels = ['raw', 'averaged', 'mapped', 'inferred'];
    let available = query.level;
    let simplified = false;
    const segments: unknown[] = [];
    // One device after the other: a long range of one device is already a heavy read.
    for (const deviceId of await devicesOf(call, query.devices)) {
      const answer = await run<{ segments: string; available: string; simplified: boolean }>(
        call,
        'processing.levelTracks',
        { deviceId, from, to, level: query.level, values: wanted, maxPoints: query.maxPoints },
      );
      if (levels.indexOf(answer.available) < levels.indexOf(available))
        available = answer.available as typeof available;
      simplified ||= answer.simplified;
      segments.push(...(JSON.parse(answer.segments) as unknown[]));
    }
    return Response.json({
      level: query.level,
      ...(wanted.length === 0 ? {} : { values: wanted }),
      availableLevel: available,
      from: from.toString(),
      to: to.toString(),
      simplified,
      segments,
    });
  };

  const mode =
    (action: 'processing.setSegmentMode' | 'processing.clearSegmentMode'): Route =>
    async (call) => {
      const segmentId = idOf(call, noSegment);
      const input =
        action === 'processing.setSegmentMode'
          ? { segmentId, ...parseBody(v1Requests.mode, call.body) }
          : { segmentId };
      const answer = await run<{ segment: string }>(call, action, input);
      return Response.json({ segment: JSON.parse(answer.segment) as unknown });
    };

  const deviceMode: Route = async (call) => {
    const answer = await run<{ mode: string }>(call, 'processing.deviceMode', {
      deviceId: idOf(call, noDevice),
    });
    return Response.json({ mode: JSON.parse(answer.mode) as unknown });
  };

  return new Map<string, Route>([
    ['GET /api/v1/segments', segments],
    ['GET /api/v1/tracks', tracks],
    ['PUT /api/v1/segments/:id/mode', mode('processing.setSegmentMode')],
    ['DELETE /api/v1/segments/:id/mode', mode('processing.clearSegmentMode')],
    ['GET /api/v1/devices/:id/mode', deviceMode],
  ]);
}
