import { describe, expect, test } from 'vitest';
import {
  addPasskey,
  cookieOf,
  origin,
  passwordCookie,
  request,
  signInWithPasskey,
  usePasskeyDeployment,
} from './support/passkey-kit.ts';
import { softwareAuthenticator } from './support/software-passkey.ts';
import { ada, type Deployed, domain, useDeployed } from './support/start-deployed.ts';

const passkeyDeployment = usePasskeyDeployment();
/** A deployment with Ada's password and no relying-party row: no passkey is configured. */
const withoutRelyingParty = useDeployed();

/** The options of a sign-in start: the start answers the same shape for every address. */
async function startSignIn(s: Deployed, email = ada.email) {
  const answer = await request(s, 'POST', '/api/auth/start', { body: { email } });
  expect(answer.status).toBe(200);
  return JSON.parse(answer.text) as {
    flow: string;
    ceremonyId: string;
    options: { challenge: string; rpId: string; timeout: number; userVerification: string };
  };
}

describe('the sign-in with a passkey', () => {
  test('the options name the host, carry a 32-byte challenge and no allowed credentials; each start is new', async () => {
    const s = await passkeyDeployment();
    const first = await startSignIn(s);
    const second = await startSignIn(s);
    expect(first.flow).toBe('authenticate');
    expect(first.options.rpId).toBe(domain);
    expect(Buffer.from(first.options.challenge, 'base64url')).toHaveLength(32);
    expect('allowCredentials' in first.options).toBe(false);
    expect(first.options.userVerification).toBe('required');
    expect(second.options.challenge).not.toBe(first.options.challenge);
    // An address that is not an account gets the same members as Ada's.
    const other = await startSignIn(s, 'nobody@example.test');
    expect(Object.keys(other).sort()).toEqual(Object.keys(first).sort());
    expect(Object.keys(other.options).sort()).toEqual(Object.keys(first.options).sort());
    // The passkey route answers the same options without any address.
    const bare = JSON.parse((await request(s, 'POST', '/api/auth/passkey')).text) as typeof first;
    expect(bare.options.rpId).toBe(domain);
    expect('allowCredentials' in bare.options).toBe(false);
  });

  test('a registered passkey signs in: the cookie is the session cookie, the body holds no token, the session answers Ada', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { authenticator, userHandle } = await addPasskey(s, cookie);
    const signedOut = await request(s, 'POST', '/api/auth/logout', { cookie });
    expect(signedOut.status).toBe(204);
    const answer = await signInWithPasskey(s, authenticator, userHandle);
    expect(answer.status).toBe(200);
    const [set] = answer.cookies;
    expect(set).toMatch(/^__Host-keelwerk_session=pss_/);
    expect(set?.split('; ')).toEqual(expect.arrayContaining(['Path=/', 'Secure', 'HttpOnly']));
    expect(answer.text).not.toContain('pss_');
    expect(JSON.parse(answer.text)).toEqual({
      user: expect.objectContaining({ id: ada.personId, email: ada.email }),
      created: false,
    });
    const profile = await request(s, 'GET', '/api/auth/session', { cookie: cookieOf(answer) });
    expect(profile.status).toBe(200);
    expect(JSON.parse(profile.text).user.id).toBe(ada.personId);
    // The passkey's sign-in is written as the last use of the passkey.
    const listed = await request(s, 'GET', '/api/me/passkeys', { cookie: cookieOf(answer) });
    expect(JSON.parse(listed.text).passkeys[0].lastUsedAt).toEqual(expect.any(String));
  });

  test('a passkey sign-in in a browser with a password session ends that session: the new cookie answers Ada, the old one 401', async () => {
    const s = await passkeyDeployment();
    const older = await passwordCookie(s);
    const { authenticator, userHandle } = await addPasskey(s, older);
    const answer = await signInWithPasskey(s, authenticator, userHandle, undefined, older);
    expect(answer.status).toBe(200);
    const fresh = cookieOf(answer);
    expect(fresh).not.toBe(older);
    const current = await request(s, 'GET', '/api/auth/session', { cookie: fresh });
    expect(current.status).toBe(200);
    expect(JSON.parse(current.text).user.id).toBe(ada.personId);
    const stale = await request(s, 'GET', '/api/auth/session', { cookie: older });
    expect(stale.status).toBe(401);
  });

  test('a sign-in refused on its origin, its challenge, its counter, or its credential writes nothing and signs in no one', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { authenticator, userHandle } = await addPasskey(s, cookie);
    // Cross-site: the chain refuses the request before the action runs.
    const crossSite = await request(s, 'POST', '/api/auth/finish', {
      body: {},
      origin: 'https://evil.test',
    });
    expect(crossSite.status).toBe(403);
    expect(crossSite.cookies).toEqual([]);
    // A wrong origin: the client data names another origin than the relying party's.
    const started1 = await startSignIn(s);
    const wrongOrigin = authenticator.assert({
      challenge: started1.options.challenge,
      rpId: started1.options.rpId,
      userHandle,
      origin: 'https://evil.example',
    });
    const refused = await request(s, 'POST', '/api/auth/finish', {
      body: { ceremonyId: started1.ceremonyId, response: wrongOrigin },
    });
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text).error.code).toBe('webauthn_failed');
    expect(refused.cookies).toEqual([]);
    // A replayed answer: the ceremony is used once, so the same finish again is refused.
    const started2 = await startSignIn(s);
    const answer = authenticator.assert({
      challenge: started2.options.challenge,
      rpId: started2.options.rpId,
      userHandle,
    });
    const body = { ceremonyId: started2.ceremonyId, response: answer };
    expect((await request(s, 'POST', '/api/auth/finish', { body })).status).toBe(200);
    // From here on nothing may change the passkey: the list is read once, and read again after the refusals.
    const before = await request(s, 'GET', '/api/me/passkeys', { cookie });
    const replay = await request(s, 'POST', '/api/auth/finish', { body });
    expect(replay.status).toBe(400);
    expect(JSON.parse(replay.text).error.code).toBe('ceremony_expired');
    expect(replay.cookies).toEqual([]);
    // An expired ceremony: five minutes later it is no longer open.
    const started3 = await startSignIn(s);
    s.time.at = s.time.at.add({ minutes: 6 });
    const late = await request(s, 'POST', '/api/auth/finish', {
      body: {
        ceremonyId: started3.ceremonyId,
        response: authenticator.assert({
          challenge: started3.options.challenge,
          rpId: started3.options.rpId,
          userHandle,
        }),
      },
    });
    expect(late.status).toBe(400);
    expect(JSON.parse(late.text).error.code).toBe('ceremony_expired');
    // A passkey that is not known here: nothing of Ada's, and the browser is told which one.
    const stranger = softwareAuthenticator(origin);
    const unknown = await signInWithPasskey(s, stranger, userHandle);
    expect(unknown.status).toBe(401);
    expect(JSON.parse(unknown.text).error.code).toBe('unknown_credential');
    expect(unknown.cookies).toEqual([]);
    // Nothing was written by a refusal: the list is the one read before them.
    const after = await request(s, 'GET', '/api/me/passkeys', { cookie });
    expect(JSON.parse(after.text).passkeys).toEqual(JSON.parse(before.text).passkeys);
  });

  test('a counter that goes back refuses the sign-in', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { authenticator, userHandle } = await addPasskey(s, cookie);
    expect((await signInWithPasskey(s, authenticator, userHandle, 2)).status).toBe(200);
    const back = await signInWithPasskey(s, authenticator, userHandle, 1);
    expect(back.status).toBe(400);
    expect(JSON.parse(back.text).error.code).toBe('webauthn_failed');
    expect(back.cookies).toEqual([]);
  });

  test('the seventh sign-in of one passkey within a minute is refused with Retry-After', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { authenticator, userHandle } = await addPasskey(s, cookie);
    const statuses: number[] = [];
    for (let n = 1; n <= 6; n++) {
      statuses.push((await signInWithPasskey(s, authenticator, userHandle)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
    const seventh = await signInWithPasskey(s, authenticator, userHandle);
    expect(seventh.status).toBe(429);
    expect(seventh.headers['retry-after']).toBeDefined();
    expect(seventh.cookies).toEqual([]);
  });

  test('an invitation answers 503 and sets no cookie', async () => {
    const s = await passkeyDeployment();
    const answer = await request(s, 'POST', '/api/auth/start', {
      body: { email: ada.email, inviteToken: 'a-made-up-invitation-token' },
    });
    expect(answer.status).toBe(503);
    expect(JSON.parse(answer.text).error.code).toBe('unavailable');
    expect(answer.cookies).toEqual([]);
  });

  test('a deployment without the relying-party row answers 503 on every passkey start', async () => {
    const s = await withoutRelyingParty();
    const answer = await request(s, 'POST', '/api/auth/start', { body: { email: ada.email } });
    expect(answer.status).toBe(503);
    expect(JSON.parse(answer.text).error.code).toBe('unavailable');
    expect(answer.cookies).toEqual([]);
  });

  test('no log line holds a challenge, a session token or an assertion of one registration and one sign-in', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const before = s.lines.length;
    const { authenticator, userHandle, challenge } = await addPasskey(s, cookie);
    const started = await startSignIn(s);
    const response = authenticator.assert({
      challenge: started.options.challenge,
      rpId: started.options.rpId,
      userHandle,
    });
    const done = await request(s, 'POST', '/api/auth/finish', {
      body: { ceremonyId: started.ceremonyId, response },
    });
    expect(done.status).toBe(200);
    const token = done.cookies[0]?.split(';')[0]?.split('=').slice(1).join('=') ?? '';
    expect(token).toMatch(/^pss_/);
    const logged = JSON.stringify(s.lines.slice(before));
    expect(s.lines.length).toBeGreaterThan(before);
    expect(logged).not.toContain(challenge);
    expect(logged).not.toContain(started.options.challenge);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(response.response.signature);
  });

  test('an attestation of a sign-in ceremony is no link: the link finish refuses it as ceremony_expired, with no cookie', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { answer } = await addPasskey(s, cookie);
    expect(answer.status).toBe(201);
    const begun = await startSignIn(s);
    const registration = softwareAuthenticator(origin).register({
      challenge: begun.options.challenge,
      rpId: domain,
    });
    const refused = await request(s, 'POST', '/api/auth/finish', {
      body: { ceremonyId: begun.ceremonyId, response: registration },
    });
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text).error.code).toBe('ceremony_expired');
    expect(refused.cookies).toEqual([]);
  });
});
