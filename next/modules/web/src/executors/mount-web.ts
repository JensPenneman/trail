import type { HttpHandler, MountContext } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import { errorResponse } from '../error-response.ts';
import { interimRoutes } from '../interim/interim-routes.ts';
import { readSettings, type Variables } from '../read-settings.ts';
import { SettingsError } from '../settings-error.ts';
import { apiHandler } from './api-handler.ts';
import { mirrorRoute } from './mirror-route.ts';

/** The answer of a path that belongs to no page: plain text, as production Trail's. */
const pageNotFound = () =>
  Promise.resolve(
    new Response('Not found.', { status: 404, headers: { 'content-type': 'text/plain' } }),
  );

/**
 * Mounts the routes of `web`: `/api`, the mirror's `/_mirror/v1`, and `/` for whatever no other
 * mount answers. The settings are read at the first request to `/api`, so that a program that only
 * needs the stores (setup, a pass) starts without them; settings that are missing or wrong are
 * logged once, and the API then answers 503 `unavailable` to every request.
 */
export function mountWeb(ctx: MountContext<unknown>, variables: Variables, perMinute: number) {
  const route = (prefix: string, handler: HttpHandler) =>
    ctx.host.route({ app: ctx.app, transport: 'web', prefix }, handler);
  let api: HttpHandler | undefined;
  const open = (): HttpHandler => {
    try {
      return apiHandler({
        settings: readSettings(variables),
        clock: ctx.clock,
        log: ctx.log,
        perMinute,
        invoker: ctx.invoker,
        surface: ctx.surface,
        ready: async () => {
          try {
            const answer = await ctx.host.fetch(
              new Request('http://localhost/_keelwerk/ready', {
                signal: AbortSignal.timeout(2_000),
              }),
            );
            return answer.ok;
          } catch {
            return false;
          }
        },
      });
    } catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      ctx.log.error('The web settings are wrong; the API answers unavailable.', {
        issues: error.issues,
      });
      return () =>
        Promise.resolve(
          errorResponse(new ApiError(503, 'unavailable', 'Trail is not configured.')),
        );
    }
  };
  route('/_mirror/v1', mirrorRoute(ctx.invoker, ctx.log));
  route('/api', (request, call) => {
    api ??= open();
    return api(request, call);
  });
  for (const [path, handler] of interimRoutes) route(path, handler);
  route('/', pageNotFound);
  return Promise.resolve({ close: () => Promise.resolve() });
}
