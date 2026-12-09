import type { Route } from '../route-types.ts';
import { requireBrowserSession } from './require-browser-session.ts';
import { signedOut } from './signed-out.ts';

type Call = Parameters<Route>[0];

/** A call that carries a token, or no browser session of a person, is 401 before anything is read: the browser's sign-in alone answers. */
export const requireBrowserCall = (call: Pick<Call, 'ctx'>): void => {
  if (call.ctx.carrier.token !== undefined) throw signedOut;
  requireBrowserSession(call.ctx.session.principal);
};
