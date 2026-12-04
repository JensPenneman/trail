import { ApiError } from './api-error.ts';
import type { Route, Routes } from './route-types.ts';

/** Paths of production Trail whose unit has not landed: they answer 503 `unavailable`, not 404. */
const later = [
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
  'GET /api/v1/locations',
  'GET /api/v1/visits',
  'GET /api/v1/trips',
  'GET /api/v1/stats/days',
  'GET /api/v1/stats/activity',
  'GET /api/v1/heatmap',
  'GET /api/v1/insights/overview',
  'GET /api/v1/insights/time',
  'GET /api/v1/insights/roads',
  'GET /api/v1/insights/places',
  'GET /api/v1/insights/place',
  'GET /api/v1/insights/ways',
  'POST /api/v1/shares',
  'POST /api/v1/share-links',
  'GET /api/v1/access-log',
  'GET /api/v1/access-log/summary',
] as const;

const notYet: Route = () => {
  throw new ApiError(503, 'unavailable', 'This is not available in this version of Trail yet.');
};

/** The routes behind the chain (budget, origin rules, body limits); every unit that lands adds its lines. */
export const chainRoutes = (): Routes => new Map<string, Route>(later.map((key) => [key, notYet]));
