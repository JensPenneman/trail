import { z } from 'zod';
import { ApiError } from '../api-error.ts';
import type { Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { requireBrowserSession } from '../routes/require-browser-session.ts';
import { signedOut } from '../routes/signed-out.ts';

type Call = Parameters<Route>[0];

const noDevice = new ApiError(404, 'not_found', 'No such device.');
const refusals = { 'core.not_found': noDevice };

const modes = [
  'stationary',
  'walking',
  'running',
  'cycling',
  'car',
  'bus',
  'tram',
  'metro',
  'train',
  'boat',
  'plane',
  'unknown',
] as const;

/** Comma-separated device ids in a query: one to fifty; absent, every device of the person. */
const devices = z
  .string()
  .transform((value) => value.split(',').filter((part) => part.length > 0))
  .pipe(z.array(z.uuid()).min(1).max(50))
  .optional();

/** The local days of a period (both ends optional: a left-out end is today, a left-out start the first day with data). */
const period = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  devices,
});
const withMode = period.extend({ mode: z.enum(modes).optional() });

/**
 * The Insights routes of `/api/v1`: the overview, one mode, the time grid and the roads. They answer a
 * browser's session alone: a request that carries a token, or none, is told to sign in, and a device that
 * is not the person's is the same 404 as an unknown one (the action refuses it before anything is read).
 * The period rules (order, span of three years) are the action's; the shapes are checked here.
 */
export function insightsRoutes(): Routes {
  const session = (call: Call): void => {
    if (call.ctx.carrier.token !== undefined) throw signedOut;
    requireBrowserSession(call.ctx.session.principal);
  };
  const queryOf = (call: Call) => Object.fromEntries(new URL(call.request.url).searchParams);
  const run = async (call: Call, input: Record<string, unknown>): Promise<unknown> => {
    const answer = (await call.invoke('processing.insights', input, refusals)) as {
      answer: string;
    };
    return JSON.parse(answer.answer) as unknown;
  };
  /** The ids asked for, lower-cased; every device of the person when none is asked for. */
  const deviceIdsOf = async (
    call: Call,
    asked: readonly string[] | undefined,
  ): Promise<string[]> => {
    if (asked !== undefined) return [...new Set(asked.map((id) => id.toLowerCase()))];
    const { devices: own } = (await call.invoke('devices.listDevices', {})) as {
      devices: readonly { id: string }[];
    };
    return own.map((device) => device.id);
  };

  const view =
    (name: 'overview' | 'time' | 'roads', schema: typeof period | typeof withMode): Route =>
    async (call) => {
      session(call);
      const query = parseBody(schema, queryOf(call));
      const mode = 'mode' in query ? query.mode : undefined;
      return Response.json(
        await run(call, {
          view: name,
          deviceIds: await deviceIdsOf(call, query.devices),
          ...(query.from === undefined ? {} : { from: query.from }),
          ...(query.to === undefined ? {} : { to: query.to }),
          ...(mode === undefined ? {} : { mode }),
        }),
      );
    };

  const mode: Route = async (call) => {
    session(call);
    const { mode: named } = parseBody(z.object({ mode: z.enum(modes) }), {
      mode: call.ctx.path.split('/')[4],
    });
    const query = parseBody(period, queryOf(call));
    return Response.json(
      await run(call, {
        view: 'mode',
        deviceIds: await deviceIdsOf(call, query.devices),
        mode: named,
        ...(query.from === undefined ? {} : { from: query.from }),
        ...(query.to === undefined ? {} : { to: query.to }),
      }),
    );
  };

  return new Map<string, Route>([
    ['GET /api/v1/insights/overview', view('overview', period)],
    ['GET /api/v1/insights/modes/:mode', mode],
    ['GET /api/v1/insights/time', view('time', withMode)],
    ['GET /api/v1/insights/roads', view('roads', withMode)],
  ]);
}
