import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';
import { linkSignInUnavailable } from './link-sign-in-unavailable.ts';

/** The passkey link routes until the link returns: 503, with the way to sign in meanwhile. */
export const passkeyLaterRoute: Route = () => {
  throw new ApiError(503, 'unavailable', linkSignInUnavailable);
};
