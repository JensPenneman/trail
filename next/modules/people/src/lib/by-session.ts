import type { Principal } from '@keelwerk/core';

/** The resolver of module-auth's sessions: the name its principals carry in `ref.resolver`. */
const sessionResolver = 'auth.session';

/** Whether a person is signed in with a session of module-auth (the kernel checks that the reference names the resolver). */
export const bySession = (principal: Principal): boolean =>
  principal.kind === 'user' && principal.ref?.resolver === sessionResolver;
