import { readdirSync, readFileSync } from 'node:fs';
import { passkeyListResponseSchema } from '@trail/contracts/passkey';
import { describe, expect, test } from 'vitest';
import {
  addPasskey,
  passwordCookie,
  request,
  usePasskeyDeployment,
} from './support/passkey-kit.ts';
import { softwareAuthenticator } from './support/software-passkey.ts';
import { ada, type Deployed } from './support/start-deployed.ts';

const passkeyDeployment = usePasskeyDeployment();
const AAGUID_ICLOUD = Buffer.from('fbfc3007154e4ecc8c0b6e020557d7bd', 'hex');

/** The list the owner's session answers, parsed with the contract's schema. */
async function listOf(s: Deployed, cookie: string) {
  const answer = await request(s, 'GET', '/api/me/passkeys', { cookie });
  expect(answer.status).toBe(200);
  return passkeyListResponseSchema.parse(JSON.parse(answer.text)).passkeys;
}

describe('adding a passkey', () => {
  test('the owner adds one on this device, and the list shows it with a name the contract reads', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    expect(await listOf(s, cookie)).toEqual([]);
    const { answer } = await addPasskey(s, cookie);
    expect(answer.status).toBe(201);
    const [passkey] = await listOf(s, cookie);
    expect(passkey).toMatchObject({
      name: 'Passkey',
      provider: null,
      rpId: 'trail.test',
      usableHere: true,
      backedUp: true,
      deviceType: 'multiDevice',
      transports: ['internal'],
      lastUsedAt: null,
    });
    expect(JSON.parse(answer.text).passkey.id).toBe(passkey?.id);
  });

  test('an authenticator on the list is named by its provider', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    await addPasskey(s, cookie, AAGUID_ICLOUD);
    const [passkey] = await listOf(s, cookie);
    expect(passkey).toMatchObject({ name: 'iCloud Keychain', provider: 'iCloud Keychain' });
  });

  test('registration with no session is 401, and a session older than ten minutes is 403; nothing is written', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    expect((await request(s, 'POST', '/api/me/passkeys/options')).status).toBe(401);
    expect((await request(s, 'POST', '/api/me/passkeys', { body: {} })).status).toBe(401);
    s.time.at = s.time.at.add({ minutes: 11 });
    const old = await request(s, 'POST', '/api/me/passkeys/options', { cookie });
    expect(old.status).toBe(403);
    expect(JSON.parse(old.text).error).toEqual({
      code: 'forbidden',
      message: 'Sign in again to add a passkey.',
    });
    expect(await listOf(s, cookie)).toEqual([]);
  });

  test('a registration refused on its origin writes nothing', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const begun = await request(s, 'POST', '/api/me/passkeys/options', { cookie });
    const { ceremonyId, options } = JSON.parse(begun.text) as {
      ceremonyId: string;
      options: { challenge: string; rp: { id: string } };
    };
    const wrong = softwareAuthenticator('https://evil.example').register({
      challenge: options.challenge,
      rpId: options.rp.id,
    });
    const answer = await request(s, 'POST', '/api/me/passkeys', {
      cookie,
      body: { ceremonyId, response: wrong },
    });
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.text).error.code).toBe('webauthn_failed');
    expect(await listOf(s, cookie)).toEqual([]);
  });

  test('a passkey past the limit of 25 is refused with 409 and the list keeps the 25', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    for (let made = 0; made < 25; made += 1) {
      expect((await addPasskey(s, cookie)).answer.status).toBe(201);
    }
    const refused = await request(s, 'POST', '/api/me/passkeys/options', { cookie });
    expect(refused.status).toBe(409);
    expect(JSON.parse(refused.text).error.code).toBe('conflict');
    expect(refused.cookies).toEqual([]);
    expect(await listOf(s, cookie)).toHaveLength(25);
  });

  test('a registration start from another site is refused with 403', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const answer = await request(s, 'POST', '/api/me/passkeys/options', {
      cookie,
      origin: 'https://evil.example',
    });
    expect(answer.status).toBe(403);
    expect(answer.cookies).toEqual([]);
  });

  test('the registration answers the address as the user name, and the handle is not the person', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    const begun = await request(s, 'POST', '/api/me/passkeys/options', { cookie });
    const { options } = JSON.parse(begun.text) as {
      options: { user: { id: string; name: string; displayName: string } };
    };
    expect(options.user).toMatchObject({ name: ada.email, displayName: ada.email });
    expect(options.user.id).not.toContain(ada.personId);
    expect(begun.text).not.toContain(ada.personId);
  });

  test('the rename, the removal and the link routes answer 503; no route revokes a credential', async () => {
    const s = await passkeyDeployment();
    const cookie = await passwordCookie(s);
    for (const [method, path] of [
      ['PATCH', '/api/me/passkeys/abc'],
      ['DELETE', '/api/me/passkeys/abc'],
      ['POST', '/api/me/passkey-links'],
      ['GET', '/api/auth/link/abc'],
    ] as const) {
      const answer = await request(s, method, path, {
        cookie,
        ...(method === 'GET' ? {} : { body: {} }),
      });
      expect(answer.status, path).toBe(503);
    }
    // A static reading of the routes: none of them reaches the action that removes a credential.
    const sources = new URL('../../../modules/web/src/', import.meta.url);
    const files = readdirSync(sources, { recursive: true }) as string[];
    for (const file of files.filter((name) => name.endsWith('.ts'))) {
      expect(readFileSync(new URL(file, sources), 'utf8'), file).not.toContain(
        'auth.credential.revoke',
      );
    }
  });
});
