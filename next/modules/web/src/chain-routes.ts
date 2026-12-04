import type { Clock, Invoker } from '@keelwerk/core';
import { ApiError } from './api-error.ts';
import { deviceRoutes } from './executors/device-routes.ts';
import type { WebSettings } from './read-settings.ts';
import type { Route, Routes } from './route-types.ts';

/** Paths of production Trail whose unit has not landed: they answer 503 `unavailable`, not 404. A `:name` segment is any one segment. */
const later = [
  'DELETE /api/admin/invites/:id',
  'POST /api/owntracks',
  'GET /api/osmand',
  'POST /api/osmand',
  'GET /api/public/share',
  'DELETE /api/me',
  'POST /api/me/passkey-links',
  'POST /api/admin/invites',
  'GET /api/export',
  'GET /api/heatmap',
  'GET /api/v1/openapi.json',
  'GET /api/v1/me',
  'GET /api/v1/devices',
  'GET /api/v1/devices/:id',
  'PATCH /api/v1/devices/:id',
  'POST /api/v1/devices/:id/mode',
  'GET /api/v1/devices/:id/location',
  'GET /api/v1/locations',
  'GET /api/v1/visits',
  'GET /api/v1/trips',
  'GET /api/v1/stats/days',
  'GET /api/v1/stats/activity',
  'GET /api/v1/heatmap',
  'GET /api/v1/insights/overview',
  'GET /api/v1/insights/modes/:mode',
  'GET /api/v1/insights/time',
  'GET /api/v1/insights/roads',
  'GET /api/v1/insights/places',
  'GET /api/v1/insights/place',
  'GET /api/v1/insights/ways',
  'POST /api/v1/shares',
  'PATCH /api/v1/shares/:id',
  'DELETE /api/v1/shares/:id',
  'POST /api/v1/shares/:id/confirm',
  'POST /api/v1/shares/incoming/:id/hide',
  'POST /api/v1/shares/incoming/:id/unhide',
  'POST /api/v1/share-links',
  'DELETE /api/v1/share-links/:id',
  'GET /api/v1/access-log',
  'GET /api/v1/access-log/summary',
] as const;

const notYet: Route = () => {
  throw new ApiError(503, 'unavailable', 'This is not available in this version of Trail yet.');
};

/** The routes behind the chain (budget, origin rules, body limits); every unit that lands adds its lines. */
export const chainRoutes = (deps: {
  readonly invoker: Invoker;
  readonly settings: WebSettings;
  readonly clock: Clock;
}): Routes =>
  new Map<string, Route>([
    ...later.map((key): [string, Route] => [key, notYet]),
    ...deviceRoutes(deps),
  ]);
