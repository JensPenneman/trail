import type { Route } from '../route-types.ts';
import { sessionUserOf } from '../routes/session-user-of.ts';
import { signedOut } from '../routes/signed-out.ts';

/** `GET /api/auth/session` and `GET /api/me`: the signed-in person, or 401 for anyone else (a session whose subject no person holds included). */
export const profileRoute: Route = async ({ invoke, ctx }) => {
  if (ctx.session.principal.kind !== 'user') throw signedOut;
  const profile = await invoke('people.me', {}, { 'people.no_person': signedOut });
  return Response.json({ user: sessionUserOf(profile) });
};
