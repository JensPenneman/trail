import { passkeyListResponseSchema } from '@trail/contracts/passkey';
import { describe, expect, test } from 'vitest';
import {
  addPasskey,
  asSignedIn,
  cookieOf,
  passwordCookie,
  request,
  signInWithPasskey,
  usePasskeyDeployment,
} from './support/passkey-kit.ts';
import { ada, type Deployed, goodPassword } from './support/start-deployed.ts';

const passkeyDeployment = usePasskeyDeployment();

/** A person of the tests beside Ada: made up. */
const bob = {
  personId: '01900000-0000-7000-8000-000000000002',
  email: 'bob@example.test',
  displayName: 'Bob',
  timeZone: 'Asia/Tokyo',
};

/** The list the session answers, parsed with the contract's schema. */
async function listOf(s: Deployed, cookie: string) {
  const answer = await request(s, 'GET', '/api/me/passkeys', { cookie });
  expect(answer.status).toBe(200);
  return passkeyListResponseSchema.parse(JSON.parse(answer.text)).passkeys;
}

/** The name of the passkey a list holds under this id. */
const nameOf = async (s: Deployed, cookie: string, id: string) =>
  (await listOf(s, cookie)).find((passkey) => passkey.id === id)?.name;

/** Ada's passkey, added through the registration routes: its id, the authenticator and the user handle. */
async function adaPasskey(s: Deployed, cookie: string) {
  const { answer, authenticator, userHandle } = await addPasskey(s, cookie);
  expect(answer.status).toBe(201);
  const id = (JSON.parse(answer.text) as { passkey: { id: string } }).passkey.id;
  return { id, authenticator, userHandle };
}

/** Bob, a second person with a password and one passkey of his own: his session cookie and the passkey's id. */
async function withBob(s: Deployed) {
  await s.operator('people.importPerson', {
    ...bob,
    joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
  });
  await s.operator('auth.signUp', { identifier: bob.email, password: goodPassword });
  const cookie = cookieOf(
    await request(s, 'POST', '/api/auth/password/login', {
      body: { email: bob.email, password: goodPassword },
    }),
  );
  const { answer } = await addPasskey(s, cookie);
  const id = (JSON.parse(answer.text) as { passkey: { id: string } }).passkey.id;
  return { cookie, id };
}

const rename = (s: Deployed, cookie: string, id: string, body: unknown, extra = {}) =>
  request(s, 'PATCH', `/api/me/passkeys/${id}`, { cookie, body, ...extra });

describe('renaming a passkey', () => {
  test('the new name shows in the list, and the answer is the list entry', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    const answer = await rename(s, cookie, id, { name: 'Work laptop' });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.text).passkey).toMatchObject({ id, name: 'Work laptop' });
    expect(await nameOf(s, cookie, id)).toBe('Work laptop');
  });

  test('a name of 60 characters is kept; 61 characters, a blank name or a control character is 400 and the name stays', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    expect((await rename(s, cookie, id, { name: 'n'.repeat(60) })).status).toBe(200);
    expect(await nameOf(s, cookie, id)).toBe('n'.repeat(60));
    for (const name of ['n'.repeat(61), '   ', 'tab\there', 'line\nbreak', 'bell\u0007']) {
      const answer = await rename(s, cookie, id, { name });
      expect(answer.status, JSON.stringify(name)).toBe(400);
      expect(JSON.parse(answer.text).error.code).toBe('validation_failed');
      expect(await nameOf(s, cookie, id)).toBe('n'.repeat(60));
    }
  });

  test('markup comes back as text, as it was sent', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    const markup = '<img src=x onerror="alert(1)"> & "quotes"';
    expect((await rename(s, cookie, id, { name: markup })).status).toBe(200);
    expect(await nameOf(s, cookie, id)).toBe(markup);
  });

  test('a refused rename writes nothing: no session, an API key, another site, another person, the password, an unknown or a malformed id', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    const bobs = await withBob(s);
    const made = await request(s, 'POST', '/api/me/tokens', {
      cookie,
      body: { name: 'assistant', scopes: ['read'], expiresAt: '2027-03-04T12:00:00Z' },
    });
    const secret = (JSON.parse(made.text) as { secret: string }).secret;
    const body = { name: 'Changed' };
    const refusals = [
      (await s.web('PATCH', `/api/me/passkeys/${id}`, { body })).status,
      (
        await s.web('PATCH', `/api/me/passkeys/${id}`, {
          body,
          headers: { authorization: `Bearer ${secret}` },
        })
      ).status,
      (await rename(s, cookie, id, body, { origin: 'https://evil.example' })).status,
      (await rename(s, cookie, bobs.id, body)).status,
      (await rename(s, cookie, 'cred_not_listed', body)).status,
      (await rename(s, cookie, 'not-an-id', body)).status,
    ];
    expect(refusals).toEqual([401, 401, 403, 404, 404, 404]);
    expect(await nameOf(s, cookie, id)).toBe('Passkey');
    expect((await listOf(s, bobs.cookie)).map((passkey) => passkey.name)).not.toContain('Changed');
  });

  test('the password credential is not a passkey: its id is 404 and nothing changes', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const answer = await rename(s, cookie, s.passwordId, { name: 'Changed' });
    expect(answer.status).toBe(404);
    expect(JSON.parse(answer.text).error.code).toBe('not_found');
    expect(await listOf(s, cookie)).toEqual([]);
  });
});

describe('removing a passkey', () => {
  test('a session older than ten minutes is refused with 403, and the passkey stays', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    s.time.at = s.time.at.add({ minutes: 11 });
    const answer = await request(s, 'DELETE', `/api/me/passkeys/${id}`, { cookie });
    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.text).error.code).toBe('forbidden');
    expect(await nameOf(s, cookie, id)).toBe('Passkey');
  });

  test('the last way to sign in is kept: 409 last_passkey, and nothing is removed', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id, authenticator, userHandle } = await adaPasskey(s, cookie);
    // The password goes, as the person, from a session that came from the passkey (a password's revocation ends the sessions it opened).
    const viaPasskey = cookieOf(await signInWithPasskey(s, authenticator, userHandle));
    const revoked = await asSignedIn(s, viaPasskey)('auth.credential.revoke', { id: s.passwordId });
    expect(revoked.ok).toBe(true);
    const answer = await request(s, 'DELETE', `/api/me/passkeys/${id}`, { cookie: viaPasskey });
    expect(answer.status).toBe(409);
    expect(JSON.parse(answer.text).error.code).toBe('last_passkey');
    expect(await nameOf(s, viaPasskey, id)).toBe('Passkey');
  });

  test('a refused removal writes nothing: no session, an API key, another site, another person, the password, an unknown id', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    const bobs = await withBob(s);
    const made = await request(s, 'POST', '/api/me/tokens', {
      cookie,
      body: { name: 'assistant', scopes: ['read'], expiresAt: '2027-03-04T12:00:00Z' },
    });
    const secret = (JSON.parse(made.text) as { secret: string }).secret;
    const refusals = [
      (await request(s, 'DELETE', `/api/me/passkeys/${id}`)).status,
      (
        await s.web('DELETE', `/api/me/passkeys/${id}`, {
          headers: { authorization: `Bearer ${secret}` },
        })
      ).status,
      (
        await request(s, 'DELETE', `/api/me/passkeys/${id}`, {
          cookie,
          origin: 'https://evil.example',
        })
      ).status,
      (await request(s, 'DELETE', `/api/me/passkeys/${bobs.id}`, { cookie })).status,
      (await request(s, 'DELETE', `/api/me/passkeys/${s.passwordId}`, { cookie })).status,
      (await request(s, 'DELETE', '/api/me/passkeys/not-an-id', { cookie })).status,
    ];
    expect(refusals).toEqual([401, 401, 403, 404, 404, 404]);
    expect(await nameOf(s, cookie, id)).toBe('Passkey');
    expect(await nameOf(s, bobs.cookie, bobs.id)).toBe('Passkey');
    const again = await request(s, 'POST', '/api/auth/password/login', {
      body: { email: ada.email, password: goodPassword },
    });
    expect(again.status).toBe(204);
    expect(again.cookies).toHaveLength(1);
  });

  test('a removed passkey cannot sign in, and the list no longer holds it', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id, authenticator, userHandle } = await adaPasskey(s, cookie);
    expect((await request(s, 'DELETE', `/api/me/passkeys/${id}`, { cookie })).status).toBe(204);
    expect(await listOf(s, cookie)).toEqual([]);
    const refused = await signInWithPasskey(s, authenticator, userHandle);
    expect(refused.status).toBe(401);
    expect(refused.cookies).toEqual([]);
  });

  test('removing the passkey a session came from ends that session', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id, authenticator, userHandle } = await adaPasskey(s, cookie);
    const viaPasskey = cookieOf(await signInWithPasskey(s, authenticator, userHandle));
    expect(viaPasskey).toMatch(/^__Host-keelwerk_session=pss_/);
    expect(await listOf(s, viaPasskey)).toHaveLength(1);
    const removed = await request(s, 'DELETE', `/api/me/passkeys/${id}`, { cookie: viaPasskey });
    expect(removed.status).toBe(204);
    expect(removed.cookies).toHaveLength(1);
    expect(removed.cookies[0]).toMatch(/^__Host-keelwerk_session=; .*Max-Age=0/);
    expect((await request(s, 'GET', '/api/me/passkeys', { cookie: viaPasskey })).status).toBe(401);
    expect(await listOf(s, cookie)).toEqual([]);
  });

  test("removing another passkey than the session's leaves the browser's cookie alone", async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const { id } = await adaPasskey(s, cookie);
    const removed = await request(s, 'DELETE', `/api/me/passkeys/${id}`, { cookie });
    expect(removed.status).toBe(204);
    expect(removed.cookies).toEqual([]);
  });
});
