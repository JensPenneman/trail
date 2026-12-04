import { adminUserListResponseSchema } from '@trail/contracts/adminUser';
import { inviteListResponseSchema } from '@trail/contracts/invite';
import { peopleResponseSchema } from '@trail/contracts/person';
import { defaultPreferences } from '@trail/contracts/preferences';
import { incomingShareListResponseSchema, shareListResponseSchema } from '@trail/contracts/share';
import { shareLinkListResponseSchema } from '@trail/contracts/shareLink';
import { sessionResponseSchema } from '@trail/contracts/user';
import { describe, expect, test } from 'vitest';
import { ada, type Deployed, goodPassword, useDeployed } from './support/start-deployed.ts';

const started = useDeployed();

/** Signs a person in: the credential as the operator makes it, then the password sign-in. */
async function signedIn(s: Deployed, email: string) {
  await s.operator('auth.signUp', { identifier: email, password: goodPassword });
  const answer = await s.web('POST', '/api/auth/password/login', {
    body: { email, password: goodPassword },
  });
  return { cookie: answer.cookies[0]?.split(';')[0] ?? '' };
}
const asAda = async () => {
  const s = await started();
  return { s, ...(await signedIn(s, ada.email)) };
};

describe('GET /api/auth/session and /api/me', () => {
  test('answer the contract: the person, with the defaults of every preference that was never set', async () => {
    const { s, cookie } = await asAda();
    for (const path of ['/api/auth/session', '/api/me']) {
      const answer = await s.web('GET', path, { headers: { cookie } });
      expect(answer.status).toBe(200);
      expect(sessionResponseSchema.parse(JSON.parse(answer.text))).toMatchObject({
        user: {
          id: ada.personId,
          timezone: 'Europe/Brussels',
          createdAt: '2026-01-01T10:00:00Z',
          preferences: defaultPreferences,
        },
      });
    }
  });
});

describe('PATCH /api/me', () => {
  test('changes the name and the preferences sent, and keeps the others', async () => {
    const { s, cookie } = await asAda();
    const patch = (body: unknown) => s.web('PATCH', '/api/me', { body, headers: { cookie } });
    const first = await patch({ displayName: '  Ada L.  ', preferences: { mapStyle: 'dark' } });
    expect(first.status).toBe(200);
    expect(sessionResponseSchema.parse(JSON.parse(first.text)).user).toMatchObject({
      displayName: 'Ada L.',
      preferences: { ...defaultPreferences, mapStyle: 'dark' },
    });
    const second = await patch({ preferences: { level: 'raw', showOwnActivity: true } });
    expect(sessionResponseSchema.parse(JSON.parse(second.text)).user).toMatchObject({
      displayName: 'Ada L.',
      preferences: { ...defaultPreferences, mapStyle: 'dark', level: 'raw', showOwnActivity: true },
    });
    const read = await s.web('GET', '/api/me', { headers: { cookie } });
    expect(JSON.parse(read.text).user.preferences).toEqual(
      JSON.parse(second.text).user.preferences,
    );
  });

  test('keeps both of two changes that arrive at the same time', async () => {
    const { s, cookie } = await asAda();
    const answers = await Promise.all([
      s.web('PATCH', '/api/me', {
        body: { preferences: { mapStyle: 'light' } },
        headers: { cookie },
      }),
      s.web('PATCH', '/api/me', { body: { preferences: { heat: 'speed' } }, headers: { cookie } }),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    const read = await s.web('GET', '/api/me', { headers: { cookie } });
    expect(JSON.parse(read.text).user.preferences).toMatchObject({
      mapStyle: 'light',
      heat: 'speed',
    });
  });

  test('refuses an unknown name, a value outside the choices, an empty change and a time zone that is none, and changes nothing', async () => {
    const { s, cookie } = await asAda();
    const refused = [
      { preferences: { colour: 'mode' } },
      { preferences: { mapStyle: 'neon' } },
      { preferences: { showOwnActivity: 'yes' } },
      { admin: true },
      { isAdmin: true },
      {},
      { displayName: '   ' },
      { timezone: 'Mars/Olympus' },
    ];
    for (const body of refused) {
      const answer = await s.web('PATCH', '/api/me', { body, headers: { cookie } });
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(JSON.parse(answer.text).error.code).toBe('validation_failed');
    }
    const read = await s.web('GET', '/api/me', { headers: { cookie } });
    expect(JSON.parse(read.text).user).toMatchObject({
      displayName: 'Ada',
      isAdmin: true,
      preferences: defaultPreferences,
    });
  });

  test('a new time zone is kept and says so in an event; the same zone again says nothing', async () => {
    const { s, cookie } = await asAda();
    const events = async () => (await s.dump()).split('timeZoneChanged').length - 1;
    const before = await events();
    await s.web('PATCH', '/api/me', { body: { timezone: 'Europe/Brussels' }, headers: { cookie } });
    expect(await events()).toBe(before);
    const moved = await s.web('PATCH', '/api/me', {
      body: { timezone: 'America/New_York' },
      headers: { cookie },
    });
    expect(JSON.parse(moved.text).user.timezone).toBe('America/New_York');
    expect(await events()).toBeGreaterThan(before);
  });

  test('is done by a signed-in browser only: nobody signed in, and a person with a session that is not module-auth’s, get no change', async () => {
    const { s } = await asAda();
    expect((await s.web('PATCH', '/api/me', { body: { displayName: 'X' } })).status).toBe(401);
    expect((await s.web('GET', '/api/me')).status).toBe(401);
    // A made-up principal of the general endpoints has no module-auth session behind it: no rule admits it.
    const forged = await s.web('POST', '/_keelwerk/v1/invoke', {
      body: { action: 'people.updateMe', input: { displayName: 'X' } },
      headers: {
        'x-test-principal': JSON.stringify({ subject: ada.personId, roles: [], claims: {} }),
      },
    });
    expect(forged.status).not.toBe(200);
  });
});

describe('GET /api/admin/users and the stubs', () => {
  test('an administrator lists the people; another person is refused; nobody signed in is 401', async () => {
    const { s, cookie } = await asAda();
    await s.operator('people.importPerson', {
      personId: '01900000-0000-7000-8000-000000000002',
      email: 'bob@example.test',
      displayName: 'Bob',
      timeZone: 'Europe/Brussels',
    });
    const list = adminUserListResponseSchema.parse(
      JSON.parse((await s.web('GET', '/api/admin/users', { headers: { cookie } })).text),
    );
    expect(list.users.map((user) => user.email).sort()).toEqual([ada.email, 'bob@example.test']);
    const bob = await signedIn(s, 'bob@example.test');
    expect(
      (await s.web('GET', '/api/admin/users', { headers: { cookie: bob.cookie } })).status,
    ).toBe(403);
    expect((await s.web('GET', '/api/admin/users')).status).toBe(401);
  });

  test('the lists that are empty in production answer empty to a signed-in person and 401 to nobody', async () => {
    const { s, cookie } = await asAda();
    const stubs = [
      ['/api/admin/invites', inviteListResponseSchema, { invites: [] }],
      ['/api/v1/people', peopleResponseSchema, { people: [] }],
      ['/api/v1/shares', shareListResponseSchema, { shares: [] }],
      ['/api/v1/shares/incoming', incomingShareListResponseSchema, { shares: [] }],
      ['/api/v1/share-links', shareLinkListResponseSchema, { links: [] }],
    ] as const;
    for (const [path, schema, empty] of stubs) {
      const answer = await s.web('GET', path, { headers: { cookie } });
      expect(answer.status, path).toBe(200);
      expect(schema.parse(JSON.parse(answer.text))).toEqual(empty);
      expect((await s.web('GET', path)).status, path).toBe(401);
    }
  });

  test('the settings of passkeys, browsers and tokens, and the other parts that come later, answer 503', async () => {
    const { s, cookie } = await asAda();
    for (const [method, path] of [
      ['GET', '/api/me/passkeys'],
      ['GET', '/api/me/sessions'],
      ['GET', '/api/me/tokens'],
      ['POST', '/api/me/tokens'],
      ['DELETE', '/api/me/tokens/abc'],
    ] as const) {
      const answer = await s.web(method, path, {
        headers: { cookie },
        ...(method === 'GET' ? {} : { body: {} }),
      });
      expect(answer.status, path).toBe(503);
    }
  });
});

describe('the pages of the interim sign-in', () => {
  test('are plain files with one script of their own and no inline script or style', async () => {
    const s = await started();
    for (const path of ['/sign-in.html', '/set-password.html']) {
      const page = await s.web('GET', path);
      expect(page.status).toBe(200);
      expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(page.headers['content-security-policy']).toContain("script-src 'self'");
      expect(page.headers['referrer-policy']).toBe('no-referrer');
      expect(page.text.match(/<script/g)).toHaveLength(1);
      expect(page.text).toContain('<script src="/interim-sign-in.js"></script>');
      expect(page.text).not.toMatch(/<style|style=| on[a-z]+=/);
    }
    const script = await s.web('GET', '/interim-sign-in.js');
    expect(script.status).toBe(200);
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8');
    // The token is read from the part after the #, sent in a body, never put in an address.
    expect(script.text).toContain('location.hash');
    expect(script.text).not.toContain('?token');
    expect((await s.web('POST', '/sign-in.html', { body: {} })).status).toBe(405);
  });
});
