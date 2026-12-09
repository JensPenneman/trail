import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';
import { sessionUserOf } from '../routes/session-user-of.ts';
import { signedOut } from '../routes/signed-out.ts';

type Call = Parameters<Route>[0];

/** The session a sign-in opened: its token (never answered) and its expiry. */
export interface OpenedSession {
  readonly sessionToken: string;
  readonly expiresAt: Temporal.Instant;
}

/**
 * The answer of a sign-in that opened a session: the cookie the action's hint sets, as the password
 * sign-in sets it, and the person of the session, which holds no token. The hint reads the expiry as
 * text; without it the cookie would end with the browser, not with the session.
 */
export async function sessionAnswer(
  call: Call,
  action: string,
  session: OpenedSession,
): Promise<Response> {
  const setCookies = call.cookies(action, {
    ...session,
    expiresAt: session.expiresAt.toString(),
  });
  if (setCookies.length === 0) {
    throw new ApiError(500, 'internal', 'The sign-in could not be completed.');
  }
  const profile = await call.invokeBearing(session.sessionToken)(
    'people.me',
    {},
    { 'people.no_person': signedOut },
  );
  const answer = Response.json({ user: sessionUserOf(profile), created: false });
  for (const cookie of setCookies) answer.headers.append('set-cookie', cookie);
  return answer;
}
