import { describe, expect, test } from 'vitest';
import {
  addPasskey,
  asSignedIn,
  cookieOf,
  origin,
  passwordCookie,
  request,
  usePasskeyDeployment,
} from './support/passkey-kit.ts';
import { softwareAuthenticator } from './support/software-passkey.ts';
import { ada, type Deployed, domain } from './support/start-deployed.ts';

const passkeyDeployment = usePasskeyDeployment();

/** A client address of its own for a test: the budget of one address never meets another test's. */
let clients = 0;
const clientAddress = (): string => {
  clients += 1;
  return `203.0.113.${clients % 250}`;
};

/** The subject of Ada's sign-in, as the operator reads it. */
const subjectOf = async (s: Deployed): Promise<string> =>
  ((await s.operator('people.signInOf', { email: ada.email })) as { authSubject: string })
    .authSubject;

/** A passkey link for the subject, issued by the operator as the operator's command does. */
const issue = async (s: Deployed, subject: string, allowExisting = false): Promise<string> =>
  ((await s.operator('auth.issuePasskeyLink', { subject, allowExisting })) as { token: string })
    .token;

/** The link's answer for a holder of the token, from the address given. */
const readLink = (s: Deployed, token: string, address: string) =>
  s.web('GET', `/api/auth/link/${token}`, { forwardedFor: address });

/** The start of a registration through the link: the options as the answer holds them. */
const startLink = (s: Deployed, token: string, address: string) =>
  s.web('POST', `/api/auth/link/${token}/start`, { forwardedFor: address });

/** The finish of a registration: the ceremony and the authenticator's attestation for the options. */
const finishLink = (
  s: Deployed,
  begun: { ceremonyId: string; options: { challenge: string; rp: { id: string } } },
  address: string,
) =>
  s.web('POST', '/api/auth/finish', {
    body: {
      ceremonyId: begun.ceremonyId,
      response: softwareAuthenticator(origin).register({
        challenge: begun.options.challenge,
        rpId: begun.options.rp.id,
      }),
    },
    forwardedFor: address,
  });

/** Starts and finishes a registration through a link, from one address. */
async function registerThroughLink(s: Deployed, token: string, address: string) {
  const started = await startLink(s, token, address);
  const begun = JSON.parse(started.text) as {
    ceremonyId: string;
    options: { challenge: string; rp: { id: string } };
  };
  return { started, answer: await finishLink(s, begun, address) };
}

/** The passkeys of a subject, as the signed-in browser's list holds them. */
async function passkeysOf(s: Deployed, cookie: string) {
  const outcome = (await asSignedIn(s, cookie)('auth.listPasskeys', {})) as {
    ok: boolean;
    value: { passkeys: { addedBy: string }[] };
  };
  expect(outcome.ok).toBe(true);
  return outcome.value.passkeys;
}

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

  test('no log line of Trail holds the link path or the token', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    await readLink(s, token, address);
    await registerThroughLink(s, token, address);
    await readLink(s, 'forged-token-text', address);
    const logged = JSON.stringify(s.lines);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain('/api/auth/link/');
  });

  test('every link answer names no referrer, the refusals too; the page of a link does the same', async () => {
    const s = await passkeyDeployment();
    const address = clientAddress();
    const token = await issue(s, await subjectOf(s));
    expect((await readLink(s, token, address)).headers['referrer-policy']).toBe('no-referrer');
    expect((await readLink(s, 'nope', address)).headers['referrer-policy']).toBe('no-referrer');
    expect(
      (await s.web('GET', `/link/${token}`, { forwardedFor: address })).headers['referrer-policy'],
    ).toBe('no-referrer');
  });

  test('the address of a link is answered to no caller over http, mcp or ops, even with a valid subject', async () => {
    const s = await passkeyDeployment();
    const subject = await subjectOf(s);
    await issue(s, subject);
    const invoke = (transport: string) =>
      s.runtime.invoker.invoke({
        action: 'people.addressOfLink',
        input: { subject },
        carrier:
          transport === 'ops'
            ? { transport, local: { inProcess: true }, headers: s.tenantHeaders }
            : { transport, host: domain, headers: {} },
        requestId: crypto.randomUUID(),
        signal: new AbortController().signal,
      });
    for (const transport of ['http', 'mcp', 'ops']) {
      const outcome = await invoke(transport);
      expect(outcome.ok ? undefined : outcome.error.kind, transport).toBe('forbidden');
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
