import type { HttpContext } from '@keelwerk/core';
import { isBrowserSession } from './is-browser-session.ts';
import { signedOut } from './signed-out.ts';

/** A call that is not a person's browser session is 401 before anything is read or called. */
export const requireBrowserSession = (principal: HttpContext['session']['principal']): void => {
  if (!isBrowserSession(principal)) throw signedOut;
};
