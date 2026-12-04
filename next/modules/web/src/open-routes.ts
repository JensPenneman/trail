import type { Clock, HttpContext } from '@keelwerk/core';
import { configRoute } from './config-route.ts';
import { healthRoute } from './executors/health-route.ts';
import { liveRoute } from './executors/live-route.ts';
import { overlandRoutes } from './executors/overland-routes.ts';
import type { WebSettings } from './read-settings.ts';
import type { Route, Routes } from './route-types.ts';

/** The routes that stand before the chain: no budget (but the stores check's), no origin rule, no JSON body; the phone's upload has limits and a body of its own. */
export const openRoutes = (deps: {
  settings: WebSettings;
  clock: Clock;
  /** Whether the stores answer. */
  ready: () => Promise<boolean>;
  /** Takes one request from the budget of the health check, or throws 429. */
  limitHealth: (ctx: HttpContext) => void;
}): Routes =>
  new Map<string, Route>([
    ['GET /api/health/live', liveRoute(deps.settings)],
    ['GET /api/health', healthRoute(deps.settings, deps.ready, deps.limitHealth)],
    ['GET /api/config', configRoute(deps.settings)],
    ...overlandRoutes(deps),
  ]);
