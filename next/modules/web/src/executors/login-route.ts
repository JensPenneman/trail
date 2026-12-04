import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';
import { loginBody } from '../routes/login-body.ts';
import { parseBody } from '../routes/parse-body.ts';

const wrong = new ApiError(401, 'unauthorized', 'E-mail or password is wrong.');

/**
 * `POST /api/auth/password/login` (the interim sign-in): checks the password through module-auth and
 * sets its session cookie from the token it hands over once; 204. The token is in no body, and a
 * wrong password and an unknown address are one answer. The rate limits are module-auth's, counted
 * for the client address the host trusts.
 */
export const loginRoute: Route = async ({ invoke, cookies, body }) => {
  const { email, password } = parseBody(loginBody, body);
  const session = (await invoke(
    'auth.login',
    { identifier: email, password },
    { 'auth.invalid_credentials': wrong },
  )) as { sessionToken: string; expiresAt: Temporal.Instant };
  // The hint reads the expiry as text; without it the cookie would end with the browser, not with the session.
  const setCookies = cookies('auth.login', { ...session, expiresAt: session.expiresAt.toString() });
  if (setCookies.length === 0) {
    throw new ApiError(500, 'internal', 'The sign-in could not be completed.');
  }
  const response = new Response(null, { status: 204 });
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
};
