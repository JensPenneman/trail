import type { ApiSurface, Clock, HttpContext, HttpHandler, Invoker, Logger } from '@keelwerk/core';
import { applyCookieHint } from '@keelwerk/core/http';
import { addressLimit } from '../address-limit.ts';
import { ApiError } from '../api-error.ts';
import { chainRoutes } from '../chain-routes.ts';
import { errorResponse } from '../error-response.ts';
import { guardCookieSite } from '../guard-cookie-site.ts';
import { guardUnsafe } from '../guard-unsafe.ts';
import { matchRoute } from '../match-route.ts';
import { openRoutes } from '../open-routes.ts';
import { readJson } from '../read-json.ts';
import type { WebSettings } from '../read-settings.ts';
import { invokeAsCaller } from './invoke-as-caller.ts';

const systemClock: Clock = { now: () => Temporal.Now.instant() };

/** The client address the host names (the socket peer, or a forwarded one from a trusted proxy). */
const addressOf = (ctx: HttpContext) => ctx.carrier.connection?.remote.address ?? 'unknown';

export interface ApiOptions {
  readonly settings: WebSettings;
  /** The runtime's clock; absent: the system clock. */
  readonly clock: Clock | undefined;
  readonly log: Logger;
  /** Whether the stores answer. */
  readonly ready: () => Promise<boolean>;
  /** The kernel's entry: the routes call actions through it as the caller of the request. */
  readonly invoker: Invoker;
  /** The app's surface: the cookie hints of the actions are read from it. */
  readonly surface: ApiSurface;
  /** The requests a client may make in a minute: 600, as production Trail has it (a test lowers it). */
  readonly perMinute: number;
}

/**
 * Every path of the dashboard's API under `/api`. First the routes that stand before the chain
 * (liveness, health, configuration), then the chain: the client's budget, the origin rules, the
 * body limits, and the route (or the JSON 404). Nothing of a body is logged.
 */
export function apiHandler(options: ApiOptions): HttpHandler {
  const { settings, log } = options;
  const budget = () => {
    const counter = addressLimit({
      limit: options.perMinute,
      windowMs: 60_000,
      clock: options.clock ?? systemClock,
    });
    return (ctx: HttpContext) => {
      const wait = counter.take(addressOf(ctx));
      if (wait !== undefined) {
        throw new ApiError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.', {
          headers: { 'retry-after': String(wait) },
        });
      }
    };
  };
  const limitApi = budget();
  const open = openRoutes({ settings, ready: options.ready, limitHealth: budget() });
  const clock = options.clock ?? systemClock;
  const chained = chainRoutes({ invoker: options.invoker, settings, clock });
  const callOf = (request: Request, ctx: HttpContext, body: unknown) => ({
    request,
    ctx,
    body,
    invoke: invokeAsCaller(options.invoker, ctx),
    cookies: (action: string, value: unknown) =>
      applyCookieHint(
        options.surface.actions.find((one) => one.ref === action)?.hints.http?.cookie,
        value,
        ctx.session,
        request.headers,
        clock.now(),
      ).setCookies,
  });

  return async (request, ctx) => {
    const path = `/api${ctx.path === '/' ? '' : ctx.path.replace(/\/$/, '')}`;
    let response: Response;
    try {
      const route = matchRoute(open, request.method, path);
      if (route !== undefined) {
        response = await route(callOf(request, ctx, undefined));
      } else {
        limitApi(ctx);
        const bytes = new Uint8Array(await request.arrayBuffer());
        guardUnsafe(request, settings.allowedOrigins, bytes.byteLength > 0);
        const body = readJson(request, bytes);
        guardCookieSite(request, ctx.carrier.token !== undefined);
        const found = matchRoute(chained, request.method, path);
        if (found === undefined) throw new ApiError(404, 'not_found', 'No such API route.');
        response = await found(callOf(request, ctx, body));
      }
    } catch (error) {
      if (error instanceof ApiError) {
        response = errorResponse(error);
      } else {
        log.error('The request failed.', {
          requestId: ctx.requestId,
          error: error instanceof Error ? error.name : 'unknown',
        });
        response = errorResponse(
          new ApiError(500, 'internal', 'Something went wrong on the server.'),
        );
      }
    }
    // The API's answers are personal and live: never cached.
    response.headers.set('cache-control', 'no-store');
    // A HEAD request is answered as the GET route answers it, without the body.
    return request.method === 'HEAD'
      ? new Response(null, { status: response.status, headers: response.headers })
      : response;
  };
}
