import { ApiError } from '../api-error.ts';

/** The answer to a call that needs a person and has none: the dashboard sends the browser to sign in. */
export const signedOut = new ApiError(401, 'unauthorized', 'Sign in to continue.');
