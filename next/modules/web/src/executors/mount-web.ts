import type { HttpHandler, MountContext, RouteSpec } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import { errorResponse } from '../error-response.ts';
import { interimRoutes } from '../interim/interim-routes.ts';
import { readSettings, type Variables } from '../read-settings.ts';
import { SettingsError } from '../settings-error.ts';
import { securityHeaders } from '../static/security-headers.ts';
import { siteHandler } from '../static/site-handler.ts';
import type { StaticFile } from '../static/static-file.ts';
import { withoutTrailingSlashes } from '../without-trailing-slashes.ts';
import { apiHandler } from './api-handler.ts';
import { mcpEndpoint } from './mcp-endpoint.ts';
import { listFiles } from './static/list-files.ts';
import { withHeaders } from './static/with-headers.ts';

/**
 * Mounts the routes of `web`: `/api`, the interim sign-in pages and `/` for whatever no other mount
 * answers: the dashboard's files. The files of the build in `WEB_DIST_DIR` are listed once, at the
 * start (without the variable there are none: the dashboard is not served). The settings are read
 * at the first request, so that a program that only needs the stores (setup, a pass) starts without
 * them; settings that are missing or wrong are logged once, and every route then answers 503
 * `unavailable`.
 */
export async function mountWeb(
  ctx: MountContext<unknown>,
  variables: Variables,
  perMinute: number,
) {
  const route = (prefix: string, handler: HttpHandler, streams?: RouteSpec['streams']) =>
    ctx.host.route(
      { app: ctx.app, transport: 'web', prefix, ...(streams === undefined ? {} : { streams }) },
      handler,
    );
  const directory = variables.WEB_DIST_DIR?.trim() ?? '';
  const files: ReadonlyMap<string, StaticFile> =
    directory === '' ? new Map() : await listFiles(directory);
  const unavailable: HttpHandler = () =>
    Promise.resolve(errorResponse(new ApiError(503, 'unavailable', 'Trail is not configured.')));
  const open = () => {
    try {
      const settings = readSettings(variables);
      const headers = securityHeaders(settings);
      const api = apiHandler({
        settings,
        clock: ctx.clock,
        log: ctx.log,
        invoker: ctx.invoker,
        perMinute,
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
      const mcp = mcpEndpoint({
        allowedOrigins: settings.allowedOrigins,
        invoker: ctx.invoker,
        log: ctx.log,
        clock: ctx.clock,
        thresholds: settings.thresholds,
      });
      return {
        api: withHeaders(api, headers),
        mcp: withHeaders(mcp, headers),
        site: withHeaders(siteHandler(files), headers),
        // The page of a passkey link: the token sits in the part after the `#`, which no server sees; no referrer anyway.
        link: withHeaders(siteHandler(files), { ...headers, 'referrer-policy': 'no-referrer' }),
        interim: (handler: HttpHandler) => withHeaders(handler, headers),
      };
    } catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      ctx.log.error('The web settings are wrong; every route answers unavailable.', {
        issues: error.issues,
      });
      return {
        api: unavailable,
        mcp: unavailable,
        site: unavailable,
        link: unavailable,
        interim: () => unavailable,
      };
    }
  };
  let opened: ReturnType<typeof open> | undefined;
  const now = () => {
    opened ??= open();
    return opened;
  };
  // The only long-lived answer under `/api` is the event stream: the host holds its slot and ends it with the session.
  route(
    '/api',
    (request, call) => now().api(request, call),
    (request, path) => request.method === 'GET' && withoutTrailingSlashes(path) === '/events',
  );
  // The MCP endpoint: its own mount, outside the `/api` chain (its checks are in `mcp/mcp-route.ts`).
  route('/mcp', (request, call) => now().mcp(request, call));
  for (const [path, handler] of interimRoutes) {
    route(path, (request, call) => now().interim(handler)(request, call));
  }
  route('/link', (request, call) => now().link(request, call));
  route('/', (request, call) => now().site(request, call));
  return { close: () => Promise.resolve() };
}
