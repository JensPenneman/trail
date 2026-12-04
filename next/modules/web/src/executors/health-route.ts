import type { HttpContext } from '@keelwerk/core';
import type { WebSettings } from '../read-settings.ts';
import { identityOf } from './identity-of.ts';

/**
 * `GET /api/health`: a round trip to the stores (`ready`); 503 only when they fail, so that the
 * edge and an uptime monitor see the API's truth. `basemap` is `none` until the server draws one.
 */
export const healthRoute =
  (settings: WebSettings, ready: () => Promise<boolean>, limit: (ctx: HttpContext) => void) =>
  async ({ ctx }: { ctx: HttpContext }): Promise<Response> => {
    limit(ctx);
    const body = identityOf(settings);
    if (!(await ready())) {
      return Response.json({ status: 'unavailable', db: 'down', ...body }, { status: 503 });
    }
    return Response.json({ status: 'ok', db: 'ok', ...body, basemap: 'none' });
  };
