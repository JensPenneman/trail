import type { Clock } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import { plainIds } from '../plain-ids.ts';
import { rawRequests } from '../raw-requests.ts';
import type { Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { signedOut } from '../routes/signed-out.ts';

type Call = Parameters<Route>[0];

const hour = 3_600_000;
/** The device of an id the framework wrote, as the dashboard reads it. */
const plainOf = (id: string): string => plainIds.uuid(id) ?? plainIds.render('dev', id) ?? id;
const byText = (a: string, b: string): number => Number(a > b) - Number(a < b);

/**
 * The raw reads of the dashboard: `/api/tracks`, `/locations`, `/visits`, `/trips` and
 * `/stats/activity`. Each reaches the person's rows through the queries of `tracks`, which find the
 * person from the session and answer a device of another person as an unknown one; a device the
 * request names that is not the person's makes the whole request 404. The answers have the shapes of
 * the contract, without stamps.
 */
export function rawRoutes(deps: { readonly clock: Clock }): Routes {
  const run = async <O>(call: Call, action: string, input: unknown): Promise<O> => {
    if (call.ctx.session.principal.kind !== 'user') throw signedOut;
    return (await call.invoke(action, input)) as O;
  };
  const queryOf = (call: Call) => Object.fromEntries(new URL(call.request.url).searchParams);

  /** The person's devices (oldest first) and time zone, with the ids asked for checked against them: a device that is not the person's makes the request 404. */
  const ownOf = async (call: Call, asked: readonly string[] | undefined) => {
    const { timeZone, devices } = await run<{
      timeZone?: string;
      devices: readonly { id: string }[];
    }>(call, 'devices.listDevices', {});
    const own = devices.map((device) => device.id);
    if (asked === undefined) return { timeZone, ids: own };
    const wanted = new Set(asked.map((id) => id.toLowerCase()));
    const found = own.filter((id) => wanted.has(plainOf(id)));
    if (found.length !== wanted.size) throw new ApiError(404, 'not_found', 'No such device.');
    return { timeZone, ids: found };
  };
  /** The ids of the devices asked for, in the person's order (oldest first); every device when none is asked for. */
  const devicesOf = async (call: Call, asked: readonly string[] | undefined): Promise<string[]> =>
    (await ownOf(call, asked)).ids;

  /** One query for each device, one after the other: a long range of one device is already a heavy read. */
  const eachDevice = async <O>(
    call: Call,
    ids: readonly string[],
    action: string,
    input: Record<string, unknown>,
  ) => {
    const answers: { deviceId: string; answer: O }[] = [];
    for (const id of ids) {
      answers.push({
        deviceId: plainOf(id),
        answer: await run<O>(call, action, { ...input, deviceId: id }),
      });
    }
    return answers;
  };

  const tracks: Route = async (call) => {
    const query = parseBody(rawRequests.tracks, queryOf(call));
    const ids = await devicesOf(call, query.deviceIds);
    const [from, to] = [new Date(query.from).toISOString(), new Date(query.to).toISOString()];
    const answers = await eachDevice<{
      total: number;
      returned: number;
      simplified: boolean;
      distanceM: number;
      firstAt?: string;
      lastAt?: string;
      points: string;
    }>(call, ids, 'tracks.rawTrack', {
      from: Temporal.Instant.from(from),
      to: Temporal.Instant.from(to),
      maxAccuracy: query.maxAccuracy,
      maxPoints: query.maxPoints,
    });
    return Response.json({
      from,
      to,
      tracks: answers.map(({ deviceId, answer }) => ({
        deviceId,
        total: answer.total,
        returned: answer.returned,
        simplified: answer.simplified,
        distanceM: answer.distanceM,
        firstAt: answer.firstAt ?? null,
        lastAt: answer.lastAt ?? null,
        points: JSON.parse(answer.points) as unknown,
      })),
    });
  };

  const locations: Route = async (call) => {
    const query = parseBody(rawRequests.locations, queryOf(call));
    const page = await run<{ items: string; nextCursor?: string }>(call, 'tracks.rawLocations', {
      deviceId: query.deviceId,
      limit: query.limit,
      ...(query.before === undefined ? {} : { before: Temporal.Instant.from(query.before) }),
    });
    return Response.json({
      items: JSON.parse(page.items) as unknown,
      nextCursor: page.nextCursor ?? null,
    });
  };

  /** Visits or trips of the devices in a range, each with its device, in the order of `timeOf` then device. */
  const events =
    (
      action: string,
      name: 'visits' | 'trips',
      timeOf: (event: Record<string, unknown>) => string,
    ): Route =>
    async (call) => {
      const query = parseBody(rawRequests.events, queryOf(call));
      const ids = await devicesOf(call, query.deviceIds);
      const answers = await eachDevice<Record<string, string>>(call, ids, action, {
        from: Temporal.Instant.from(new Date(query.from).toISOString()),
        to: Temporal.Instant.from(new Date(query.to).toISOString()),
      });
      const all = answers.flatMap(({ deviceId, answer }) =>
        (JSON.parse(answer[name] ?? '[]') as Record<string, unknown>[]).map((event) => ({
          deviceId,
          ...event,
        })),
      );
      all.sort((a, b) => byText(timeOf(a), timeOf(b)) || byText(a.deviceId, b.deviceId));
      return Response.json({ [name]: all });
    };

  const activity: Route = async (call) => {
    const query = parseBody(rawRequests.activity, queryOf(call));
    const ids = await devicesOf(call, query.deviceIds);
    const answers = await eachDevice<{ from: string; to: string; buckets: string }>(
      call,
      ids,
      'tracks.rawActivity',
      { hours: query.hours },
    );
    const current = Math.floor(deps.clock.now().epochMilliseconds / hour) * hour;
    const buckets = answers.flatMap(({ deviceId, answer }) =>
      (JSON.parse(answer.buckets) as { start: string }[]).map((bucket) => ({
        ...bucket,
        deviceId,
      })),
    );
    buckets.sort((a, b) => byText(a.start, b.start) || byText(a.deviceId, b.deviceId));
    return Response.json({
      from: answers[0]?.answer.from ?? new Date(current - (query.hours - 1) * hour).toISOString(),
      to: answers[0]?.answer.to ?? new Date(current + hour).toISOString(),
      buckets,
    });
  };

  /** The day statistics of the devices in a range of local days, oldest day first, then by device. */
  const days: Route = async (call) => {
    const query = parseBody(rawRequests.days, queryOf(call));
    const { timeZone, ids } = await ownOf(call, query.deviceIds);
    const answers = await eachDevice<{ timezone: string; days: string }>(
      call,
      ids,
      'tracks.dayStats',
      { from: query.from, to: query.to },
    );
    const all = answers.flatMap(({ deviceId, answer }) =>
      (JSON.parse(answer.days) as { date: string }[]).map((day) => ({ ...day, deviceId })),
    );
    all.sort((a, b) => byText(a.date, b.date) || byText(a.deviceId, b.deviceId));
    return Response.json({ timezone: answers[0]?.answer.timezone ?? timeZone ?? 'UTC', days: all });
  };

  return new Map<string, Route>([
    ['GET /api/tracks', tracks],
    ['GET /api/locations', locations],
    [
      'GET /api/visits',
      events('tracks.rawVisits', 'visits', (visit) => String(visit.arrivedAt ?? visit.recordedAt)),
    ],
    ['GET /api/trips', events('tracks.rawTrips', 'trips', (trip) => String(trip.startedAt))],
    ['GET /api/stats/activity', activity],
    ['GET /api/stats/days', days],
  ]);
}
