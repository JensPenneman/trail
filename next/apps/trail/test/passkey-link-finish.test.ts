import { describe, expect, test } from 'vitest';
import {
  cookieOf,
  origin,
  passwordCookie,
  request,
  usePasskeyDeployment,
} from './support/passkey-kit.ts';
import {
  clientAddress,
  finishLink,
  issue,
  passkeysOf,
  startLink,
  subjectOf,
} from './support/passkey-link-kit.ts';
import { softwareAuthenticator } from './support/software-passkey.ts';
import { ada, type Deployed, domain, goodPassword } from './support/start-deployed.ts';

const passkeyDeployment = usePasskeyDeployment();

/** Grace, a second person of the tenant, signed in with her password: the session's cookie. */
async function graceSignedIn(s: Deployed): Promise<string> {
  const grace = 'grace@example.test';
  await s.operator('people.importPerson', {
    personId: '01900000-0000-7000-8000-000000000002',
    email: grace,
    displayName: 'Grace',
    timeZone: 'Europe/Brussels',
    isAdmin: false,
    joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
  });
  await s.operator('auth.signUp', { identifier: grace, password: goodPassword });
  return cookieOf(
    await request(s, 'POST', '/api/auth/password/login', {
      body: { email: grace, password: goodPassword },
    }),
  );
}

describe('a passkey link, finished by another person or after a retirement', () => {
  test("a signed-in browser of another person registers nothing on Ada's link: the passkey goes to Ada", async () => {
    const s = await passkeyDeployment();
    const graceCookie = await graceSignedIn(s);
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const started = await s.web('POST', '/api/auth/link/start', {
      body: { token },
      forwardedFor: address,
      headers: { cookie: graceCookie },
    });
    const begun = JSON.parse(started.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    const finished = await s.web('POST', '/api/auth/finish', {
      body: {
        ceremonyId: begun.ceremonyId,
        response: softwareAuthenticator(origin).register({
          challenge: begun.options.challenge,
          rpId: begun.options.rp.id,
        }),
      },
      forwardedFor: address,
      headers: { cookie: graceCookie },
    });
    expect(finished.status).toBe(200);
    expect(JSON.parse(finished.text)).toMatchObject({ user: { email: ada.email } });
    const adaCookie = await passwordCookie(s);
    expect((await passkeysOf(s, adaCookie)).map((passkey) => passkey.addedBy)).toEqual(['link']);
  });

  test("the session a signed-in browser of another person had ends when that browser finishes Ada's link", async () => {
    const s = await passkeyDeployment();
    const graceCookie = await graceSignedIn(s);
    const before = await s.web('GET', '/api/me', { headers: { cookie: graceCookie } });
    expect(before.status).toBe(200);
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const started = await s.web('POST', '/api/auth/link/start', {
      body: { token },
      forwardedFor: address,
      headers: { cookie: graceCookie },
    });
    const begun = JSON.parse(started.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    const finished = await s.web('POST', '/api/auth/finish', {
      body: {
        ceremonyId: begun.ceremonyId,
        response: softwareAuthenticator(origin).register({
          challenge: begun.options.challenge,
          rpId: begun.options.rp.id,
        }),
      },
      forwardedFor: address,
      headers: { cookie: graceCookie },
    });
    expect(finished.status).toBe(200);
    const adaCookie = cookieOf(finished);
    expect(adaCookie).not.toBe(graceCookie);
    expect((await s.web('GET', '/api/me', { headers: { cookie: graceCookie } })).status).toBe(401);
    expect((await s.web('GET', '/api/me', { headers: { cookie: adaCookie } })).status).toBe(200);
  });

  test('the finish of a ceremony begun on a link since retired answers link_invalid, writes nothing, sets no cookie', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const subject = await subjectOf(s);
    const older = await issue(s, subject);
    const started = await startLink(s, older, address);
    const begun = JSON.parse(started.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    await issue(s, subject);
    const finished = await finishLink(s, begun, address);
    expect(finished.status).toBe(404);
    expect(JSON.parse(finished.text).error.code).toBe('link_invalid');
    expect(finished.cookies).toEqual([]);
    expect(await passkeysOf(s, await passwordCookie(s))).toEqual([]);
  });

  test('the eleventh request of a client, a finish among them, answers 429 with no cookie', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const authenticator = softwareAuthenticator(origin);
    const finishUnknown = () =>
      s.web('POST', '/api/auth/finish', {
        body: {
          ceremonyId: crypto.randomUUID(),
          response: authenticator.register({ challenge: 'AAAA', rpId: domain }),
        },
        forwardedFor: address,
      });
    for (let made = 1; made <= 10; made += 1) {
      expect((await finishUnknown()).status, `request ${made}`).not.toBe(429);
    }
    const refused = await finishUnknown();
    expect(refused.status).toBe(429);
    expect(JSON.parse(refused.text).error.code).toBe('rate_limited');
    expect(refused.cookies).toEqual([]);
  });
});
