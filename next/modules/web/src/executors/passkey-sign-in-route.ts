import { ApiError } from '../api-error.ts';
import type { Route, Routes } from '../route-types.ts';
import { linkSignInUnavailable } from '../routes/link-sign-in-unavailable.ts';
import { parseBody } from '../routes/parse-body.ts';
import { passkeyBodies } from '../routes/passkey-bodies.ts';
import { sessionUserOf } from '../routes/session-user-of.ts';
import { signedOut } from '../routes/signed-out.ts';
import { passkeyRefusals } from './passkey-refusals.ts';

/** The answer of a step of the sign-in that is not yet in this version: the password sign-in is the way in meanwhile. */
const returnsLater = new ApiError(503, 'unavailable', linkSignInUnavailable);

/** The options of a sign-in the browser holds a passkey for; the start names no address, so every caller gets the same answer. */
const options = async (call: Parameters<Route>[0]) => {
  const started = (await call.invoke('auth.startPasskeySignIn', {}, passkeyRefusals)) as {
    ceremonyId: string;
    options: object;
  };
  return { ceremonyId: started.ceremonyId, options: started.options };
};

/** `POST /api/auth/start`: the address is checked for its shape and never used; an invitation is not yet accepted. */
const start: Route = async (call) => {
  const { inviteToken } = parseBody(passkeyBodies.start, call.body);
  if (inviteToken !== undefined) {
    throw new ApiError(
      503,
      'unavailable',
      'Sign-up with an invitation is not available in this version of Trail yet.',
    );
  }
  return Response.json({ flow: 'authenticate', ...(await options(call)) });
};

/** `POST /api/auth/passkey`: the options of a sign-in with a passkey the browser holds, for a button or autofill. */
const passkey: Route = async (call) => Response.json(await options(call));

/**
 * `POST /api/auth/finish` with an assertion: the module checks it and opens a session, which the cookie
 * carries (set as the password sign-in sets it); the answer holds the person and no token. An attestation
 * is a registration of the link, not a sign-in: it answers 503 until the link returns.
 */
const finish: Route = async ({ invoke, invokeBearing, cookies, body }) => {
  const { ceremonyId, response } = parseBody(passkeyBodies.finish, body);
  if (!('signature' in response.response)) throw returnsLater;
  const session = (await invoke(
    'auth.signInWithPasskey',
    {
      ceremonyId,
      credential: {
        id: response.id,
        rawId: response.rawId,
        type: response.type,
        response: response.response,
      },
    },
    passkeyRefusals,
  )) as { sessionToken: string; expiresAt: Temporal.Instant };
  // The hint reads the expiry as text; without it the cookie would end with the browser, not with the session.
  const setCookies = cookies('auth.signInWithPasskey', {
    ...session,
    expiresAt: session.expiresAt.toString(),
  });
  if (setCookies.length === 0) {
    throw new ApiError(500, 'internal', 'The sign-in could not be completed.');
  }
  const profile = await invokeBearing(session.sessionToken)(
    'people.me',
    {},
    { 'people.no_person': signedOut },
  );
  const answer = Response.json({ user: sessionUserOf(profile), created: false });
  for (const cookie of setCookies) answer.headers.append('set-cookie', cookie);
  return answer;
};

/** The passkey sign-in routes (discoverable passkeys only; the sign-in reads no address). */
export const passkeySignInRoutes: Routes = new Map<string, Route>([
  ['POST /api/auth/start', start],
  ['POST /api/auth/passkey', passkey],
  ['POST /api/auth/finish', finish],
]);
