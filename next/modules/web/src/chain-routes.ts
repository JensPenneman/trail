import type { Clock, Invoker } from '@keelwerk/core';
import { ApiError } from './api-error.ts';
import { adminUsersRoute } from './executors/admin-users-route.ts';
import { deviceRoutes } from './executors/device-routes.ts';
import { eventsRoute } from './executors/events-route.ts';
import { loginRoute } from './executors/login-route.ts';
import { logoutRoute } from './executors/logout-route.ts';
import { passkeyListRoutes } from './executors/passkey-list-route.ts';
import { passkeyManageRoutes } from './executors/passkey-manage-route.ts';
import { passkeyRegisterRoutes } from './executors/passkey-register-route.ts';
import { passkeySignInRoutes } from './executors/passkey-sign-in-route.ts';
import { profileRoute } from './executors/profile-route.ts';
import { rawRoutes } from './executors/raw-routes.ts';
import { resetRoute } from './executors/reset-route.ts';
import { stubRoute } from './executors/stub-route.ts';
import { tokenRoutes } from './executors/token-routes.ts';
import { updateMeRoute } from './executors/update-me-route.ts';
import { v1Routes } from './executors/v1-routes.ts';
import type { WebSettings } from './read-settings.ts';
import type { Route, Routes } from './route-types.ts';
import { passkeyLaterRoute } from './routes/passkey-later-route.ts';

/** Paths of production Trail whose unit has not landed: they answer 503 `unavailable`, not 404. A `:name` segment is any one segment. */
const later = [
  'DELETE /api/admin/invites/:id',
  'POST /api/locations/delete',
  'POST /api/owntracks',
  'GET /api/osmand',
  'POST /api/osmand',
  'GET /api/public/share',
  'DELETE /api/me',
  'POST /api/me/passkey-links',
  'GET /api/me/sessions',
  'POST /api/me/sessions/revoke-others',
  'DELETE /api/me/sessions/:id',
  'PATCH /api/me/tokens/:id',
  'POST /api/me/tokens/:id/roll',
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
  'GET /api/v1/stats/modes',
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

/** The routes of the passkey links, which answer 503 until they return (the interim sign-in stands in). */
const passkeyLater = ['GET /api/auth/link/:token', 'POST /api/auth/link/:token/start'] as const;

/** The routes behind the chain (budget, origin rules, body limits); every unit that lands adds its lines. */
export const chainRoutes = (deps: {
  readonly invoker: Invoker;
  readonly settings: WebSettings;
  readonly clock: Clock;
}): Routes =>
  new Map<string, Route>([
    ...later.map((key): [string, Route] => [key, notYet]),
    ...deviceRoutes(deps),
    ...rawRoutes(deps),
    ...tokenRoutes(deps),
    ...v1Routes(),
    ...passkeySignInRoutes,
    ...passkeyListRoutes,
    ...passkeyRegisterRoutes,
    ...passkeyManageRoutes,
    ...passkeyLater.map((key): [string, Route] => [key, passkeyLaterRoute]),
    ['GET /api/events', eventsRoute(deps.clock)],
    ['GET /api/auth/session', profileRoute],
    ['POST /api/auth/password/login', loginRoute],
    ['POST /api/auth/password/reset', resetRoute],
    ['POST /api/auth/logout', logoutRoute],
    ['GET /api/me', profileRoute],
    ['PATCH /api/me', updateMeRoute],
    ['GET /api/admin/users', adminUsersRoute],
    ['GET /api/admin/invites', stubRoute('invites')],
    ['GET /api/v1/people', stubRoute('people')],
    ['GET /api/v1/shares', stubRoute('shares')],
    ['GET /api/v1/shares/incoming', stubRoute('shares')],
    ['GET /api/v1/share-links', stubRoute('links')],
  ]);
