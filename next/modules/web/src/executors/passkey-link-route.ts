import { randomBytes } from 'node:crypto';
import type { Clock } from '@keelwerk/core';
import { addressLimit } from '../address-limit.ts';
import { addressOf } from '../address-of.ts';
import { ApiError } from '../api-error.ts';
import { errorResponse } from '../error-response.ts';
import type { Refusals, Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { passkeyBodies } from '../routes/passkey-bodies.ts';
import { sessionUserOf } from '../routes/session-user-of.ts';
import { signedOut } from '../routes/signed-out.ts';
import { passkeyRefusals } from './passkey-refusals.ts';

type Call = Parameters<Route>[0];

/** The longest token the routes read: a token of the link is far shorter, so a longer one is no link. */
const longestToken = 256;

/** The answer of a link that is unknown, forged, used, expired or of no person: one answer for all of them. */
const linkInvalid = new ApiError(
  404,
  'link_invalid',
  'This link does not work. Ask for a new one.',
);

const linkRefusals: Refusals = {
  ...passkeyRefusals,
  'auth.link_invalid': linkInvalid,
  'people.no_person': linkInvalid,
};

/** The answers of a link's finish: the link's own refusals, and the ceremony's (a session ceremony is refused here). */
const finishRefusals: Refusals = { ...passkeyRefusals, 'auth.link_invalid': linkInvalid };

/**
 * Every answer of a link route carries `Referrer-Policy: no-referrer`, the token sits in the path: a
 * refusal too, which is made here as the answer so that the header goes with it.
 */
const shielded =
  (route: Route): Route =>
  async (call) => {
    let answer: Response;
    try {
      answer = await route(call);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      answer = errorResponse(error);
    }
    answer.headers.set('referrer-policy', 'no-referrer');
    return answer;
  };

/** The token of a link route's path: `/auth/link/<token>` or `/auth/link/<token>/start` (the path after `/api`). */
const tokenOf = (call: Call): string => {
  const token = call.ctx.path.split('/')[3] ?? '';
  if (token.length > longestToken) throw linkInvalid;
  return token;
};

/** The link's subject and expiry, and the address of its person: the two answers every link route needs. */
const linkOf = async (call: Call, token: string) => {
  const link = (await call.invoke('auth.checkPasskeyLink', { token }, linkRefusals)) as {
    subject: string;
    expiresAt: Temporal.Instant;
  };
  const { email } = (await call.invoke(
    'people.addressOfLink',
    { subject: link.subject },
    linkRefusals,
  )) as { email: string };
  return { email, expiresAt: link.expiresAt };
};

/**
 * `GET /api/auth/link/:token`: the address the link is for and its expiry, to the holder of the token
 * only. Its answer says which kind of link it is, so the page knows what to offer.
 */
const check: Route = async (call) => {
  const { email, expiresAt } = await linkOf(call, tokenOf(call));
  return Response.json({ kind: 'passkey', email, expiresAt: expiresAt.toString() });
};

/**
 * `POST /api/auth/link/:token/start`: the options of a passkey for the link's person, with the address
 * as the user's name. A fresh handle nonce per start, kept in no variable beyond this request.
 */
const start: Route = async (call) => {
  const token = tokenOf(call);
  const { email } = await linkOf(call, token);
  const handleNonce = randomBytes(32).toString('base64url');
  const started = (await call.invoke(
    'auth.startLinkRegistration',
    { token, handleNonce },
    linkRefusals,
  )) as { ceremonyId: string; options: { user: { id: string } } & Record<string, unknown> };
  const { user } = started.options;
  return Response.json({
    ceremonyId: started.ceremonyId,
    options: { ...started.options, user: { ...user, name: email, displayName: email } },
  });
};

/** The passkey link routes, and the finish of a link's attestation (which `POST /api/auth/finish` hands over). */
export interface PasskeyLinks {
  readonly routes: Routes;
  readonly finish: (call: Call, body: unknown) => Promise<Response>;
}

/**
 * The link routes of one process: ten link requests a minute per client address, the failed token
 * tries are counted by the framework (its bucket per link), and no answer names a token, a subject,
 * an address or a nonce.
 */
export function passkeyLinkRoutes(clock: Clock): PasskeyLinks {
  const budget = addressLimit({ limit: 10, windowMs: 60_000, clock });
  const spend = (call: Call) => {
    const wait = budget.take(addressOf(call.ctx));
    if (wait !== undefined) {
      throw new ApiError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.', {
        headers: { 'retry-after': String(wait) },
      });
    }
  };
  const limited =
    (route: Route): Route =>
    (call) => {
      spend(call);
      return route(call);
    };

  /**
   * The finish of a link's registration: the credential is added to the link's person, the cookie is
   * set as a sign-in sets it, and the answer holds the person and no token.
   */
  const finish = async (call: Call, body: unknown): Promise<Response> => {
    spend(call);
    const { ceremonyId, response } = parseBody(passkeyBodies.add, body);
    const session = (await call.invoke(
      'auth.finishLinkRegistration',
      {
        ceremonyId,
        credential: {
          id: response.id,
          rawId: response.rawId,
          type: response.type,
          response: response.response,
        },
      },
      finishRefusals,
    )) as { sessionToken: string; expiresAt: Temporal.Instant };
    const setCookies = call.cookies('auth.finishLinkRegistration', {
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
  };

  return {
    finish,
    routes: new Map<string, Route>([
      ['GET /api/auth/link/:token', shielded(limited(check))],
      ['POST /api/auth/link/:token/start', shielded(limited(start))],
    ]),
  };
}
