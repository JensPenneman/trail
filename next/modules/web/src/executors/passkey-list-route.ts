import type { Route, Routes } from '../route-types.ts';
import { passkeysOf } from './passkeys-of.ts';

/** `GET /api/me/passkeys`: the list of the signed-in person's passkeys. */
export const passkeyListRoutes: Routes = new Map<string, Route>([
  ['GET /api/me/passkeys', async (call) => Response.json({ passkeys: await passkeysOf(call) })],
]);
