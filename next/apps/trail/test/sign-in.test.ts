import { findPlaintext } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { ada, type Deployed, goodPassword, useDeployed } from './support/start-deployed.ts';

const started = useDeployed();

const login = (s: Deployed, email: string, password: string, forwardedFor?: string) =>
  s.web('POST', '/api/auth/password/login', {
    body: { email, password },
    ...(forwardedFor === undefined ? {} : { forwardedFor }),
  });
/** The `name=value` of the session cookie an answer sets. */
const cookieOf = (answer: { cookies: readonly string[] }) => answer.cookies[0]?.split(';')[0] ?? '';
/** A client address of the documentation range, by number. */
const client = (n: number) => `198.51.100.${n}`;

/** The deployment with Ada's credential (made as the operator's command makes it). */
async function withCredential() {
  const s = await started();
  await s.operator('auth.signUp', { identifier: ada.email, password: goodPassword });
  return s;
}

describe('the sign-in with a password', () => {
  test('the right password sets the session cookie and the profile answers that person', async () => {
    const s = await withCredential();
    const answer = await login(s, ada.email, goodPassword);
    expect(answer.status).toBe(204);
    expect(answer.text).toBe('');
    const [cookie] = answer.cookies;
    expect(cookie).toMatch(/^__Host-keelwerk_session=pss_/);
    for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) {
      expect(cookie?.split('; ')).toContain(attribute);
    }
    expect(cookie).not.toContain('Domain');
    // The session lasts as the configuration says: 30 days.
    expect(cookie).toContain(`Max-Age=${30 * 24 * 3600}`);
    const profile = await s.web('GET', '/api/auth/session', {
      headers: { cookie: cookieOf(answer) },
    });
    expect(profile.status).toBe(200);
    expect(JSON.parse(profile.text)).toMatchObject({
      user: { id: ada.personId, email: ada.email, displayName: 'Ada', isAdmin: true },
    });
    expect((await s.web('GET', '/api/me', { headers: { cookie: cookieOf(answer) } })).status).toBe(
      200,
    );
    // Nothing signed in: 401.
    expect((await s.web('GET', '/api/auth/session')).status).toBe(401);
  });

  test('a wrong password and an unknown account get the same answer', async () => {
    const s = await withCredential();
    const wrong = await login(s, ada.email, 'not-the-right-password');
    const unknown = await login(s, 'nobody@example.test', 'not-the-right-password');
    expect(wrong.status).toBe(401);
    expect(wrong.cookies).toEqual([]);
    expect({ status: unknown.status, text: unknown.text, cookies: unknown.cookies }).toEqual({
      status: wrong.status,
      text: wrong.text,
      cookies: wrong.cookies,
    });
    expect(JSON.parse(wrong.text)).toEqual({
      error: { code: 'unauthorized', message: 'E-mail or password is wrong.' },
    });
  });

  test("attempts are bounded by keelwerk's own limits: ten a minute for a client address, five failures for an address", async () => {
    const s = await withCredential();
    // Ten attempts with ten different addresses of mail from one client address, then the eleventh is refused.
    const statuses: number[] = [];
    for (let n = 1; n <= 11; n++) {
      statuses.push(
        (await login(s, `nobody${n}@example.test`, 'not-the-right-password', client(1))).status,
      );
    }
    expect(statuses).toEqual([...new Array<number>(10).fill(401), 429]);
    // Another client address has a budget of its own.
    expect((await login(s, 'other@example.test', 'not-the-right-password', client(2))).status).toBe(
      401,
    );
    // Five failures for Ada's address, from five clients, and even the right password is refused.
    for (let n = 3; n <= 7; n++) {
      expect((await login(s, ada.email, 'not-the-right-password', client(n))).status).toBe(401);
    }
    const refused = await login(s, ada.email, goodPassword, client(8));
    expect(refused.status).toBe(429);
    expect(refused.cookies).toEqual([]);
  });

  test('behind a proxy the limit counts the forwarded address the host trusts, and from a peer that is not trusted every address is one', async () => {
    const trusted = await withCredential();
    const attempt = (s: Deployed, n: number) =>
      login(s, `nobody${n}@example.test`, 'not-the-right-password', client(n)).then(
        (a) => a.status,
      );
    // Eleven different forwarded addresses: each has its own budget.
    const own: number[] = [];
    for (let n = 1; n <= 11; n++) own.push(await attempt(trusted, n));
    expect(own).toEqual(new Array<number>(11).fill(401));
    await trusted.stop();
    // The peer is outside the trusted network: the header names nobody and the eleventh is refused.
    const untrusted = await started({ proxies: '10.0.0.0/8' });
    const shared: number[] = [];
    for (let n = 1; n <= 11; n++) shared.push(await attempt(untrusted, n));
    expect(shared).toEqual([...new Array<number>(10).fill(401), 429]);
  });

  test('a request from another site is refused as the chain refuses it, and nothing is signed in', async () => {
    const s = await withCredential();
    const body = { email: ada.email, password: goodPassword };
    const otherOrigin = await s.web('POST', '/api/auth/password/login', {
      body,
      origin: 'https://evil.test',
    });
    const crossSite = await s.web('POST', '/api/auth/password/login', {
      body,
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    const noOrigin = await s.web('POST', '/api/auth/password/login', { body, origin: '' });
    const reset = await s.web('POST', '/api/auth/password/reset', {
      body: { token: 'x', newPassword: goodPassword },
      origin: 'https://evil.test',
    });
    for (const answer of [otherOrigin, crossSite, noOrigin, reset]) {
      expect(answer.status).toBe(403);
      expect(JSON.parse(answer.text).error.code).toBe('origin_not_allowed');
      expect(answer.cookies).toEqual([]);
    }
  });

  test('logout ends the session at the server', async () => {
    const s = await withCredential();
    const cookie = cookieOf(await login(s, ada.email, goodPassword));
    expect((await s.web('GET', '/api/me', { headers: { cookie } })).status).toBe(200);
    const out = await s.web('POST', '/api/auth/logout', { headers: { cookie } });
    expect(out.status).toBe(204);
    expect(out.cookies.join()).toContain('__Host-keelwerk_session=;');
    // The cookie that was cleared is not what ends it: the same cookie is dead at the server.
    expect((await s.web('GET', '/api/me', { headers: { cookie } })).status).toBe(401);
    expect((await s.web('POST', '/api/auth/logout')).status).toBe(204);
  });

  test('a session whose subject no person holds is nobody: 401 where a person is needed, and a person without a sign-in is reached by no subject', async () => {
    const s = await withCredential();
    // Bob has a row and no credential; Eve has a credential and no row.
    await s.operator('people.importPerson', {
      personId: '01900000-0000-7000-8000-000000000002',
      email: 'bob@example.test',
      displayName: 'Bob',
      timeZone: 'Europe/Brussels',
    });
    await s.operator('auth.signUp', { identifier: 'eve@example.test', password: goodPassword });
    const cookie = cookieOf(await login(s, 'eve@example.test', goodPassword));
    expect(cookie).not.toBe('');
    for (const [method, path] of [
      ['GET', '/api/auth/session'],
      ['GET', '/api/me'],
      ['GET', '/api/admin/users'],
      ['GET', '/api/admin/invites'],
    ] as const) {
      expect((await s.web(method, path, { headers: { cookie } })).status, path).toBe(401);
    }
    expect(
      (await s.web('PATCH', '/api/me', { body: { displayName: 'Eve' }, headers: { cookie } }))
        .status,
    ).toBe(401);
    // Bob's row is untouched and Ada's sign-in still answers Ada.
    const adas = cookieOf(await login(s, ada.email, goodPassword));
    const users = JSON.parse(
      (await s.web('GET', '/api/admin/users', { headers: { cookie: adas } })).text,
    );
    expect(users.users.map((user: { email: string }) => user.email).sort()).toEqual([
      ada.email,
      'bob@example.test',
    ]);
  });

  test('the passkey sign-in routes answer 503 and point to the page', async () => {
    const s = await started();
    for (const [method, path] of [
      ['POST', '/api/auth/start'],
      ['POST', '/api/auth/passkey'],
      ['POST', '/api/auth/finish'],
      ['GET', '/api/auth/link/abc'],
      ['POST', '/api/auth/link/abc/start'],
    ] as const) {
      const answer = await s.web(method, path, { body: method === 'POST' ? {} : undefined });
      expect(answer.status, path).toBe(503);
      expect(JSON.parse(answer.text).error).toEqual({
        code: 'unavailable',
        message: 'Passkey sign-in returns next week. Sign in with your password at /sign-in.html',
      });
    }
  });

  test('neither the password nor the session token stays in a log line, a row or an answer', async () => {
    const s = await withCredential();
    const answer = await login(s, ada.email, goodPassword);
    const token = cookieOf(answer).split('=')[1] ?? '';
    const secrets = [goodPassword, token, token.split('_')[2] ?? ''];
    const wrong = await login(s, ada.email, 'a-wrong-secret-phrase-1');
    secrets.push('a-wrong-secret-phrase-1');
    expect(findPlaintext(await s.dump(), secrets)).toEqual([]);
    expect(findPlaintext(JSON.stringify(s.lines) + answer.text + wrong.text, secrets)).toEqual([]);
  });
});
