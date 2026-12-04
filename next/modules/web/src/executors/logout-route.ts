import type { Route } from '../route-types.ts';

/** `POST /api/auth/logout`: ends the session at the server and clears its cookie; 204 (also for a caller with none). */
export const logoutRoute: Route = async ({ invoke, cookies, ctx }) => {
  if (ctx.session.principal.kind === 'user') await invoke('auth.logout', {});
  const response = new Response(null, { status: 204 });
  for (const cookie of cookies('auth.logout', undefined))
    response.headers.append('set-cookie', cookie);
  return response;
};
