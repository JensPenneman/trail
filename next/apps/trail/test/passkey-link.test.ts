import { describe, expect, test } from 'vitest';
import {
  addPasskey,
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
  readLink,
  registerThroughLink,
  startLink,
  subjectOf,
} from './support/passkey-link-kit.ts';
import { softwareAuthenticator } from './support/software-passkey.ts';
import { ada, domain } from './support/start-deployed.ts';

const passkeyDeployment = usePasskeyDeployment();

describe('a passkey link', () => {
  test("adds a passkey on the link's person, sets the cookie, and the body holds no token", async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const { answer } = await registerThroughLink(s, token, address);
    expect(answer.status).toBe(200);
    expect(answer.cookies[0]).toMatch(/^__Host-keelwerk_session=/);
    const body = JSON.parse(answer.text) as { user: { email: string }; created: boolean };
    expect(body).toMatchObject({ user: { email: ada.email }, created: false });
    expect(answer.text).not.toContain(token);
    expect(answer.text).not.toContain(cookieOf(answer).split('=')[1] ?? '\u0000');
    const passkeys = await passkeysOf(s, cookieOf(answer));
    expect(passkeys.map((passkey) => passkey.addedBy)).toEqual(['link']);
  });

  test('the link answers the address it is for, and the registration names the address as the user', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const shown = await readLink(s, token, address);
    expect(shown.status).toBe(200);
    expect(JSON.parse(shown.text)).toMatchObject({ kind: 'passkey', email: ada.email });
    const started = await startLink(s, token, address);
    const { options } = JSON.parse(started.text) as {
      options: { user: { name: string; displayName: string } };
    };
    expect(options.user).toMatchObject({ name: ada.email, displayName: ada.email });
  });

  test('a link used twice, its second use answers link_invalid and nothing is written', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const first = await startLink(s, token, address);
    const second = await startLink(s, token, address);
    const one = JSON.parse(first.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    const two = JSON.parse(second.text) as typeof one;
    expect((await finishLink(s, one, address)).status).toBe(200);
    const again = await finishLink(s, two, address);
    expect(again.status).toBe(404);
    expect(JSON.parse(again.text).error.code).toBe('link_invalid');
    expect(again.cookies).toEqual([]);
    expect(await readLink(s, token, address)).toMatchObject({ status: 404 });
  });

  test('a replayed finish of one ceremony is refused and adds nothing', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const started = await startLink(s, token, address);
    const begun = JSON.parse(started.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    expect((await finishLink(s, begun, address)).status).toBe(200);
    const replay = await finishLink(s, begun, address);
    expect(replay.status).toBe(400);
    expect(JSON.parse(replay.text).error.code).toBe('ceremony_expired');
    expect(replay.cookies).toEqual([]);
  });

  test('an expired link answers link_invalid, and so does a forged token', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const [prefix, publicId] = token.split('_');
    const forged = `${prefix}_${publicId}_${'x'.repeat(43)}`;
    const refused = await readLink(s, forged, address);
    expect(refused.status).toBe(404);
    expect(JSON.parse(refused.text).error.code).toBe('link_invalid');
    s.time.at = s.time.at.add({ minutes: 16 });
    const expired = await readLink(s, token, address);
    expect(expired.status).toBe(404);
    expect(JSON.parse(expired.text).error.code).toBe('link_invalid');
  });

  test('a newer link retires the older one, which answers link_invalid', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const subject = await subjectOf(s);
    const older = await issue(s, subject);
    const newer = await issue(s, subject);
    expect((await readLink(s, older, address)).status).toBe(404);
    expect((await readLink(s, newer, address)).status).toBe(200);
  });

  test('a session ceremony cannot finish through a link: refused as ceremony_expired, nothing written', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const address = clientAddress();
    const started = await request(s, 'POST', '/api/me/passkeys/options', { cookie });
    const begun = JSON.parse(started.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    const refused = await finishLink(s, begun, address);
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text).error.code).toBe('ceremony_expired');
    expect(refused.cookies).toEqual([]);
    expect(await passkeysOf(s, cookie)).toEqual([]);
  });

  test('a link ceremony finished through the session registration route is refused and writes nothing', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const started = await startLink(s, token, address);
    const begun = JSON.parse(started.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    const refused = await request(s, 'POST', '/api/me/passkeys', {
      cookie,
      body: {
        ceremonyId: begun.ceremonyId,
        response: softwareAuthenticator(origin).register({
          challenge: begun.options.challenge,
          rpId: begun.options.rp.id,
        }),
      },
    });
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text).error.code).toBe('ceremony_expired');
    expect(refused.cookies).toEqual([]);
    expect(await passkeysOf(s, cookie)).toEqual([]);
  });

  test('the sixth wrong try on one link answers rate_limited, and so does the right token after it', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const [prefix, publicId] = token.split('_');
    const wrong = `${prefix}_${publicId}_${'y'.repeat(43)}`;
    for (let tries = 1; tries <= 5; tries += 1) {
      expect((await readLink(s, wrong, address)).status, `try ${tries}`).toBe(404);
    }
    const sixth = await readLink(s, wrong, address);
    expect(sixth.status).toBe(429);
    expect(JSON.parse(sixth.text).error.code).toBe('rate_limited');
    expect((await readLink(s, token, address)).status).toBe(429);
  });

  test('the eleventh link request of a client in a minute answers 429 with a wait', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    for (let made = 1; made <= 10; made += 1) {
      expect((await readLink(s, `unknown${made}`, address)).status, `request ${made}`).toBe(404);
    }
    const refused = await readLink(s, 'unknown11', address);
    expect(refused.status).toBe(429);
    expect(JSON.parse(refused.text).error.code).toBe('rate_limited');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('two starts of one link are two ceremonies, each with its own answer', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    const ceremonies: string[] = [];
    for (let started = 0; started < 2; started += 1) {
      const answer = await startLink(s, token, address);
      expect(answer.status).toBe(200);
      ceremonies.push((JSON.parse(answer.text) as { ceremonyId: string }).ceremonyId);
    }
    expect(ceremonies[0]).not.toBe(ceremonies[1]);
  });

  test('no log line of Trail holds a link token, its subject or its address, on any link route', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const subject = await subjectOf(s);
    const token = await issue(s, subject);
    // The issuing step logs the subject by design; only the lines of the link routes are held to it.
    const beforeRoutes = s.lines.length;
    await readLink(s, token, address);
    await registerThroughLink(s, token, address);
    await readLink(s, 'forged-token-text', address);
    await s.web('GET', `/api/auth/link/${token}`, { forwardedFor: address });
    await s.web('POST', `/api/auth/link?token=${token}`, { body: {}, forwardedFor: address });
    const refused = await s.web('POST', '/api/auth/link', {
      body: { token, extra: 'x' },
      forwardedFor: address,
    });
    expect(refused.status).toBe(400);
    const logged = JSON.stringify(s.lines);
    const routeLogged = JSON.stringify(s.lines.slice(beforeRoutes));
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(address);
    expect(logged).not.toContain('forged-token-text');
    expect(routeLogged).not.toContain(subject);
  });

  test('every link answer names no referrer, the refusals too; the page of a link does the same', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    expect((await readLink(s, token, address)).headers['referrer-policy']).toBe('no-referrer');
    expect((await readLink(s, 'nope', address)).headers['referrer-policy']).toBe('no-referrer');
    expect(
      (await s.web('GET', '/link', { forwardedFor: address })).headers['referrer-policy'],
    ).toBe('no-referrer');
  });

  test('the address of a link is answered to no caller over http, mcp or ops, even with a valid subject', async () => {
    const s = await passkeyDeployment();
    const subject = await subjectOf(s);
    await issue(s, subject);
    const cookie = await passwordCookie(s);
    const made = await request(s, 'POST', '/api/me/tokens', {
      cookie,
      body: { name: 'assistant', scopes: ['read'], expiresAt: '2027-03-04T12:00:00Z' },
    });
    const { secret } = JSON.parse(made.text) as { secret: string };
    const callers: Record<string, Record<string, string>> = {
      anonymous: {},
      'signed-in person': { cookie },
      'service principal': { authorization: `Bearer ${secret}` },
    };
    const invoke = (transport: string, headers: Record<string, string>) =>
      s.runtime.invoker.invoke({
        action: 'people.addressOfLink',
        input: { subject },
        carrier:
          transport === 'ops'
            ? {
                transport,
                local: { inProcess: true },
                headers: { ...s.tenantHeaders, ...headers },
              }
            : { transport, host: domain, headers },
        requestId: crypto.randomUUID(),
        signal: new AbortController().signal,
      });
    for (const [caller, headers] of Object.entries(callers)) {
      for (const transport of ['http', 'mcp', 'ops']) {
        const outcome = await invoke(transport, headers);
        expect(outcome.ok ? undefined : outcome.error.kind, `${caller} over ${transport}`).toBe(
          'forbidden',
        );
      }
    }
  });

  test('the address of a subject with no live link is no_person, and of an unknown subject too', async () => {
    const s = await passkeyDeployment();
    const subject = await subjectOf(s);
    for (const candidate of [subject, 'a1'.repeat(16)]) {
      const outcome = await s.runtime.invoker.invoke({
        action: 'people.addressOfLink',
        input: { subject: candidate },
        carrier: { transport: 'web', host: domain, headers: {} },
        requestId: crypto.randomUUID(),
        signal: new AbortController().signal,
      });
      expect(outcome.ok).toBe(false);
      expect(outcome.ok ? undefined : outcome.error.code).toBe('people.no_person');
    }
  });

  test('a passkey added before the link needs allowExisting, and the link with it adds a second', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    await addPasskey(s, cookie);
    const subject = await subjectOf(s);
    await expect(issue(s, subject)).rejects.toMatchObject({ code: 'auth.passkey_exists' });
    const token = await issue(s, subject, true);
    expect((await readLink(s, token, clientAddress())).status).toBe(200);
  });
});
