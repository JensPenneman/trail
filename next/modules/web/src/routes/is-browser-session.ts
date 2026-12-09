import type { HttpContext } from '@keelwerk/core';

/** The module-auth resolver of a browser's session: the name its principals carry in `via`. */
const sessionResolver = 'auth.session';

/** Whether a principal is a person signed in with a browser session (not an API key, a device token or a service). */
export const isBrowserSession = (principal: HttpContext['session']['principal']): boolean =>
  principal.kind === 'user' && principal.via === sessionResolver;
