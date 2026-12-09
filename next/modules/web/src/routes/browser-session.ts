import type { HttpContext } from '@keelwerk/core';
import { signedOut } from './signed-out.ts';

/** The module-auth resolver of a browser's session: the name its principals carry in `via`. */
const sessionResolver = 'auth.session';

/** Whether a principal is a person signed in with a browser session (not an API key, a device token or a service). */
export const isBrowserSession = (principal: HttpContext['session']['principal']): boolean =>
  principal.kind === 'user' && principal.via === sessionResolver;

/** A call that is not a person's browser session is 401 before anything is read or called. */
export const requireBrowserSession = (principal: HttpContext['session']['principal']): void => {
  if (!isBrowserSession(principal)) throw signedOut;
};
