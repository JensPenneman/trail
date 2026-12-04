import type { Principal } from '@keelwerk/core';

/** The id of module-auth's session resolver: the name its principals carry in `ref.resolver`. */
const sessionResolverId = 'auth.session';

/**
 * Whether a person is signed in with a session (the browser's cookie), as against an API token or
 * another credential: the kernel checks that the reference of a resolver's answer names that
 * resolver, so nothing else passes for a session. Rules that make an action session-only deny the
 * principal for which this is false.
 */
export const bySession = (principal: Principal): boolean =>
  principal.kind === 'user' && principal.ref?.resolver === sessionResolverId;
