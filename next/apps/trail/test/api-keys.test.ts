import { erasure } from '@keelwerk/events';
import { apiKeyListResponseSchema, apiKeyWithSecretResponseSchema } from '@trail/contracts/apiKey';
import { describe, expect, test } from 'vitest';
import { useShadowWeb } from './support/shadow-web.ts';
import { ada, type Deployed, goodPassword, useDeployed } from './support/start-deployed.ts';

const started = useDeployed();

/** The section of a database dump that holds the keys table. */
const keysTable = (dump: string) =>
  dump.split('-- table ').find((part) => part.startsWith('"trail"."api_keys__key"')) ?? '';

/** A person of the tests beside Ada: made up. */
const bob = {
  personId: '01900000-0000-7000-8000-000000000002',
  email: 'bob@example.test',
  displayName: 'Bob',
  timeZone: 'Asia/Tokyo',
};
/** The expiry of a key made at the tests' start: 90 days ahead. */
const ninetyDays = '2027-03-04T12:00:00Z';
/** A key that no one holds: made up, shaped like a real one. */
const unknownKey = `kwk_${'a'.repeat(26)}_${'b'.repeat(52)}`;

/** The `name=value` of the session cookie an answer sets. */
const cookieOf = (answer: { cookies: readonly string[] }) => answer.cookies[0]?.split(';')[0] ?? '';

/** Ada, or Bob too, signed in with the password: the session cookie of each. */
async function withPersons(s: Deployed) {
  await s.operator('auth.signUp', { identifier: ada.email, password: goodPassword });
  await s.operator('people.importPerson', {
    ...bob,
    joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
  });
  await s.operator('auth.signUp', { identifier: bob.email, password: goodPassword });
  const signIn = async (email: string) =>
    cookieOf(
      await s.web('POST', '/api/auth/password/login', { body: { email, password: goodPassword } }),
    );
  return { ada: await signIn(ada.email), bob: await signIn(bob.email) };
}

/** A key made by the session's person with the given changes to the request. */
const makeKey = (s: Deployed, cookie: string, change: Record<string, unknown> = {}) =>
  s.web('POST', '/api/me/tokens', {
    headers: { cookie },
    body: { name: 'assistant', scopes: ['read'], expiresAt: ninetyDays, ...change },
  });

/** A request as the key's bearer: the key in the header, no session. */
const asKey = (secret: string) => ({ headers: { authorization: `Bearer ${secret}` } });

describe('the owner makes, lists and revokes keys', () => {
  test('a key is made once: the 201 holds the secret, the list shows the key without it, newest first', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const first = await makeKey(s, cookies.ada, { name: 'first' });
    expect(first.status).toBe(201);
    const made = apiKeyWithSecretResponseSchema.parse(JSON.parse(first.text));
    expect(made.secret).toMatch(/^kwk_[a-z2-7]{26}_[a-z2-7]{52}$/);
    expect(made.token).toMatchObject({
      name: 'first',
      hint: (made.secret.split('_')[1] ?? '').slice(-4),
      status: 'active',
      scopes: ['read'],
      lastUsedAt: null,
      revokedAt: null,
    });
    s.time.at = s.time.at.add({ minutes: 1 });
    const second = await makeKey(s, cookies.ada, { name: 'second' });
    const later = apiKeyWithSecretResponseSchema.parse(JSON.parse(second.text));

    const listed = await s.web('GET', '/api/me/tokens', { headers: { cookie: cookies.ada } });
    expect(listed.status).toBe(200);
    const list = apiKeyListResponseSchema.parse(JSON.parse(listed.text));
    expect(list.tokens.map((token) => token.id)).toEqual([later.token.id, made.token.id]);
    expect(listed.text).not.toContain(made.secret);
    expect(listed.text).not.toContain(made.secret.split('_')[2] ?? '');
  });

  test('the body is refused: a scope other than read, no expiry, a past one, one beyond a year, a name empty or too long', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const refused = [
      { scopes: ['write'] },
      { scopes: ['read', 'write'] },
      { expiresAt: undefined },
      { expiresAt: '2026-12-01T00:00:00Z' },
      { expiresAt: '2027-12-06T12:00:00Z' },
      { name: '' },
      { name: 'x'.repeat(61) },
    ];
    for (const change of refused) {
      const answer = await makeKey(s, cookie, change);
      expect(answer.status, JSON.stringify(change)).toBe(400);
      expect(JSON.parse(answer.text).error.code).toBe('validation_failed');
    }
    expect((await makeKey(s, cookie, { name: 'x'.repeat(60) })).status).toBe(201);
  });

  test('a key reads nothing of the dashboard, its own endpoints included, and writes nothing', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const made = apiKeyWithSecretResponseSchema.parse(JSON.parse((await makeKey(s, cookie)).text));
    const { secret } = made;
    const before = await s.dump();
    const attempts = [
      ['GET', '/api/me'],
      ['GET', '/api/devices'],
      ['GET', '/api/me/tokens'],
      ['POST', '/api/me/tokens', { name: 'by key', scopes: ['read'], expiresAt: ninetyDays }],
      ['DELETE', `/api/me/tokens/${made.token.id}`],
      ['POST', '/_keelwerk/v1/invoke', { action: 'people.me', input: {} }],
    ] as const;
    for (const [method, path, body] of attempts) {
      const answer = await s.web(method, path, {
        ...asKey(secret),
        ...(body === undefined ? {} : { body }),
      });
      // The owner's token routes answer a key the signed-out way; the rest of the dashboard refuses it by the app's rule.
      const ownerTokenRoute = path.startsWith('/api/me/tokens');
      expect(answer.status, `${method} ${path}`).toBe(ownerTokenRoute ? 401 : 403);
    }
    // The event stream refuses the key before it opens: 401, not a stream.
    expect((await s.web('GET', '/api/events', asKey(secret))).status).toBe(401);
    // No key is written. (The database changes by the timers a used key schedules, which are not keys.)
    expect(keysTable(await s.dump())).toBe(keysTable(before));
  });

  test('a malformed, an unknown, a revoked or an expired key gets the host answer 401 before any route', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const { secret } = apiKeyWithSecretResponseSchema.parse(
      JSON.parse((await makeKey(s, cookie)).text),
    );
    for (const token of ['kwk_nope', unknownKey]) {
      const answer = await s.web('GET', '/api/me/tokens', asKey(token));
      expect(answer.status).toBe(401);
      expect(answer.headers['www-authenticate']).toMatch(/^Bearer/);
    }
    // The key in the query is no credential: 401 without a session.
    expect((await s.web('GET', `/api/me/tokens?token=${secret}`)).status).toBe(401);
    // Expired: the clock moves past its expiry.
    s.time.at = Temporal.Instant.from('2027-03-05T00:00:00Z');
    expect((await s.web('GET', '/api/me/tokens', asKey(secret))).status).toBe(401);
  });

  test('a revoked key stops at the next request, and revoking it again is 204', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const made = apiKeyWithSecretResponseSchema.parse(JSON.parse((await makeKey(s, cookie)).text));
    const path = `/api/me/tokens/${made.token.id}`;
    expect((await s.web('GET', '/api/me/tokens', asKey(made.secret))).status).toBe(401);
    expect((await s.web('DELETE', path, { headers: { cookie } })).status).toBe(204);
    expect((await s.web('GET', '/api/me/tokens', asKey(made.secret))).status).toBe(401);
    expect((await s.web('DELETE', path, { headers: { cookie } })).status).toBe(204);
    const list = apiKeyListResponseSchema.parse(
      JSON.parse((await s.web('GET', '/api/me/tokens', { headers: { cookie } })).text),
    );
    expect(list.tokens).toMatchObject([{ id: made.token.id, status: 'revoked' }]);
  });

  test('a key revoked beyond the newest hundred is revoked again with 204', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const old = apiKeyWithSecretResponseSchema.parse(
      JSON.parse((await makeKey(s, cookie, { name: 'old' })).text),
    );
    expect(
      (await s.web('DELETE', `/api/me/tokens/${old.token.id}`, { headers: { cookie } })).status,
    ).toBe(204);
    // A person holds a hundred unrevoked keys at most: these hundred are newer than the revoked one.
    for (let made = 0; made < 100; made += 1) {
      s.time.at = s.time.at.add({ seconds: 1 });
      expect((await makeKey(s, cookie, { name: `key ${made}` })).status).toBe(201);
    }
    expect(
      (await s.web('DELETE', `/api/me/tokens/${old.token.id}`, { headers: { cookie } })).status,
    ).toBe(204);
  });

  test('a key in use is listed as active, however many newer keys were made and revoked after it', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const kept = apiKeyWithSecretResponseSchema.parse(
      JSON.parse((await makeKey(s, cookie, { name: 'kept' })).text),
    );
    for (let made = 0; made < 100; made += 1) {
      s.time.at = s.time.at.add({ seconds: 1 });
      const churn = apiKeyWithSecretResponseSchema.parse(
        JSON.parse((await makeKey(s, cookie, { name: `churn ${made}` })).text),
      );
      expect(
        (await s.web('DELETE', `/api/me/tokens/${churn.token.id}`, { headers: { cookie } })).status,
      ).toBe(204);
    }
    const list = apiKeyListResponseSchema.parse(
      JSON.parse((await s.web('GET', '/api/me/tokens', { headers: { cookie } })).text),
    );
    expect(list.tokens.find((token) => token.id === kept.token.id)).toMatchObject({
      status: 'active',
      revokedAt: null,
    });
    expect(list.tokens).toHaveLength(101);
  });

  test("another person's key is unknown to a person, and no id is refused as 404", async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const made = apiKeyWithSecretResponseSchema.parse(
      JSON.parse((await makeKey(s, cookies.ada)).text),
    );
    expect(
      (
        await s.web('DELETE', `/api/me/tokens/${made.token.id}`, {
          headers: { cookie: cookies.bob },
        })
      ).status,
    ).toBe(404);
    expect(
      (await s.web('DELETE', '/api/me/tokens/not-an-id', { headers: { cookie: cookies.bob } }))
        .status,
    ).toBe(404);
    const bobs = apiKeyListResponseSchema.parse(
      JSON.parse((await s.web('GET', '/api/me/tokens', { headers: { cookie: cookies.bob } })).text),
    );
    expect(bobs.tokens).toEqual([]);
    expect((await s.web('GET', '/api/me/tokens', asKey(made.secret))).status).toBe(401);
  });

  test('a request that makes a key from another site is refused, and nothing is made', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const answer = await makeKey(s, cookie, {});
    expect(answer.status).toBe(201);
    const refused = await s.web('POST', '/api/me/tokens', {
      headers: { cookie, 'sec-fetch-site': 'cross-site' },
      body: { name: 'stolen', scopes: ['read'], expiresAt: ninetyDays },
    });
    expect(refused.status).toBe(403);
    const list = apiKeyListResponseSchema.parse(
      JSON.parse((await s.web('GET', '/api/me/tokens', { headers: { cookie } })).text),
    );
    expect(list.tokens).toHaveLength(1);
  });

  test('the secret is in no row, no log line and no answer after the one that makes the key', async () => {
    const s = await started();
    const cookie = (await withPersons(s)).ada;
    const { secret } = apiKeyWithSecretResponseSchema.parse(
      JSON.parse((await makeKey(s, cookie)).text),
    );
    await s.web('GET', '/api/me/tokens', { headers: { cookie } });
    await s.web('GET', '/api/me/tokens', asKey(secret));
    expect(await s.dump()).not.toContain(secret);
    expect(await s.dump()).not.toContain(secret.split('_')[2] ?? '');
    expect(JSON.stringify(s.lines)).not.toContain(secret);
  });
});

describe('the keys in the app as deployed, with the workers', () => {
  const shadowStarted = useShadowWeb();
  /** The clock of the shadow moves by 31 seconds at a step, so every timer that is armed fires. */
  const settle = async (world: Awaited<ReturnType<typeof shadowStarted>>, steps: number) => {
    for (let step = 1; step <= steps; step += 1) {
      await world.runtime.advanceTo(world.at(31 * step));
    }
    await world.runtime.drainJobs();
  };

  test("erasing a person removes their keys and leaves another person's", async () => {
    const eraser = erasure({ pollMs: 3_600_000 });
    const world = await shadowStarted({ eraser });
    const keyOf = async (cookie: string) =>
      apiKeyWithSecretResponseSchema.parse(
        JSON.parse(
          (
            await world.web('POST', '/api/me/tokens', {
              headers: { cookie },
              body: { name: 'assistant', scopes: ['read'], expiresAt: ninetyDays },
            })
          ).text,
        ),
      );
    const adas = await keyOf(world.forAda.cookie);
    const bobs = await keyOf(world.forBob.cookie);
    // Ada's sign-in subject is the one her keys are held under (the person row links it).
    const adaSubject = (await world.shadow.rows('people.person')).find(
      (row) => row.id === ada.personId,
    ) as { authSubject?: string } | undefined;
    expect(adaSubject?.authSubject).toMatch(/^[0-9a-f]{32}$/);
    await world.operator('core.eraseSubject', {
      subjectId: adaSubject?.authSubject ?? '',
      reason: 'subjectRequest',
    });
    // The erasure is a job: the jobs run, the erasure worker takes its step, and the jobs run again.
    await world.runtime.drainJobs();
    await eraser.pass();
    await world.runtime.drainJobs();
    expect((await world.web('GET', '/api/me/tokens', asKey(adas.secret))).status).toBe(401);
    const listed = apiKeyListResponseSchema.parse(
      JSON.parse(
        (await world.web('GET', '/api/me/tokens', { headers: { cookie: world.forBob.cookie } }))
          .text,
      ),
    );
    expect(listed.tokens.map((token) => token.id)).toEqual([bobs.token.id]);
  });

  test("a key's last use is recorded though rule R1 refuses the key on the dashboard", async () => {
    const world = await shadowStarted();
    const made = apiKeyWithSecretResponseSchema.parse(
      JSON.parse(
        (
          await world.web('POST', '/api/me/tokens', {
            headers: { cookie: world.forAda.cookie },
            body: { name: 'assistant', scopes: ['read'], expiresAt: ninetyDays },
          })
        ).text,
      ),
    );
    const refused = await world.web('GET', '/api/me/tokens', asKey(made.secret));
    expect(refused.status).toBe(401);
    // The last use is stamped by the module's timer, an hour after the key's first request at most.
    await settle(world, 130);
    const listed = apiKeyListResponseSchema.parse(
      JSON.parse(
        (await world.web('GET', '/api/me/tokens', { headers: { cookie: world.forAda.cookie } }))
          .text,
      ),
    );
    expect(listed.tokens).toMatchObject([{ id: made.token.id, lastUsedAt: expect.any(String) }]);
  });
});
