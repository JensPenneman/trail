import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';

/** The passkey sign-in routes until passkeys return: 503, with the way to sign in meanwhile. */
export const passkeyLaterRoute: Route = () => {
  throw new ApiError(
    503,
    'unavailable',
    'Passkey sign-in returns next week. Sign in with your password at /sign-in.html',
  );
};
