import { createApiKeyRequestSchema } from '@trail/contracts/apiKey';
import { describe, expect, test } from 'vitest';
import { ApiError } from '../src/api-error.ts';
import { tokenRoutes } from '../src/executors/token-routes.ts';
import type { Route } from '../src/route-types.ts';
import { createKeyBody } from '../src/routes/create-key-body.ts';
import { signedOut } from '../src/routes/signed-out.ts';

/*
 * The owner's key routes with the action calls answered by hand: what each route asks of the module,
 * what it answers, and what it never sends. The whole chain, the app's rules and the key's own refusals
 * are in apps/trail/test/api-keys.test.ts.
 */

const now = Temporal.Instant.from('2026-12-04T12:00:00Z');
const clock = { now: () => now };
const routes = tokenRoutes({ clock });
const routeOf = (key: string): Route => {
  const route = routes.get(key);
  if (route === undefined) throw new Error(`no route ${key}`);
  return route;
};
const personId = '01900000-0000-7000-8000-000000000001';
const keyId = '01900000-0000-7000-8000-0000000000a1';
const otherKeyId = '01900000-0000-7000-8000-0000000000a2';
const publicId = `${'a'.repeat(22)}7k2q`;

interface Recorded {
  readonly action: string;
  readonly input: unknown;
}

/** A call of a route: the principal, the path under /api, the body, and the action answers of the test. */
function callOf(options: {
  path: string;
  principal?: { kind: string; via?: string };
  body?: unknown;
  answers?: Readonly<Record<string, (input: unknown) => unknown>>;
}) {
  const recorded: Recorded[] = [];
  const invoke = async (action: string, input: unknown) => {
    recorded.push({ action, input });
    const answer = options.answers?.[action];
    if (answer === undefined) throw new Error(`no answer for ${action}`);
    return answer(input);
  };
  const call = {
    request: new Request(`https://trail.test/api${options.path}`),
    ctx: {
      path: options.path,
      session: {
        principal: options.principal ?? { kind: 'user', subject: personId, via: 'auth.session' },
      },
    },
    body: options.body,
    invoke,
    invokeBearing: () => invoke,
    cookies: () => [],
  };
  return { call: call as unknown as Parameters<Route>[0], recorded };
}

/** The module's row of a key: the verifier is in it, and the routes must never send it. */
const row = (overrides: Record<string, unknown> = {}) => ({
  id: keyId,
  publicId,
  label: 'assistant',
  scopes: ['read'],
  createdAt: Temporal.Instant.from('2026-12-01T12:00:00Z'),
  expiresAt: Temporal.Instant.from('2027-03-04T12:00:00Z'),
  lastUsedAt: undefined,
  revokedAt: undefined,
  verifier: 'hidden-verifier-value',
  ...overrides,
});

const validBody = { name: 'assistant', scopes: ['read'], expiresAt: '2027-03-04T12:00:00Z' };

describe('GET /api/me/tokens', () => {
  test('asks the module for the unrevoked keys and the newest hundred revoked ones, and answers each key without its verifier', async () => {
    const { call, recorded } = callOf({
      path: '/me/tokens',
      answers: {
        'api-keys.key.query': (input) =>
          (input as { filter: { revokedAt: unknown } }).filter.revokedAt === null
            ? {
                items: [
                  row({
                    id: otherKeyId,
                    createdAt: Temporal.Instant.from('2026-11-30T12:00:00Z'),
                    expiresAt: Temporal.Instant.from('2026-12-02T12:00:00Z'),
                  }),
                ],
              }
            : { items: [row({ revokedAt: Temporal.Instant.from('2026-12-03T12:00:00Z') })] },
      },
    });
    const answer = await routeOf('GET /api/me/tokens')(call);
    expect(answer.status).toBe(200);
    const sort = [{ field: 'createdAt', direction: 'desc' }];
    expect(recorded).toEqual([
      { action: 'api-keys.key.query', input: { filter: { revokedAt: null }, sort, first: 100 } },
      {
        action: 'api-keys.key.query',
        input: { filter: { revokedAt: { isNull: false } }, sort, first: 100 },
      },
    ]);
    const text = await answer.text();
    expect(text).not.toContain('hidden-verifier-value');
    const body = JSON.parse(text) as { tokens: Record<string, unknown>[] };
    expect(body.tokens).toEqual([
      {
        id: keyId,
        name: 'assistant',
        hint: '7k2q',
        scopes: ['read'],
        expiresAt: '2027-03-04T12:00:00Z',
        createdAt: '2026-12-01T12:00:00Z',
        lastUsedAt: null,
        lastUsedIp: null,
        revokedAt: '2026-12-03T12:00:00Z',
        status: 'revoked',
      },
      {
        id: otherKeyId,
        name: 'assistant',
        hint: '7k2q',
        scopes: ['read'],
        expiresAt: '2026-12-02T12:00:00Z',
        createdAt: '2026-11-30T12:00:00Z',
        lastUsedAt: null,
        lastUsedIp: null,
        revokedAt: null,
        status: 'expired',
      },
    ]);
  });

  test('a person with no signed-in session is answered 401 before the module is asked', async () => {
    const { call, recorded } = callOf({ path: '/me/tokens', principal: { kind: 'anonymous' } });
    await expect(routeOf('GET /api/me/tokens')(call)).rejects.toMatchObject({ status: 401 });
    expect(recorded).toEqual([]);
  });
});

describe('POST /api/me/tokens', () => {
  test('makes the key with the read scope and the expiry, and answers 201 with the secret once', async () => {
    const secret = `kwk_${'a'.repeat(26)}_${'b'.repeat(52)}`;
    const { call, recorded } = callOf({
      path: '/me/tokens',
      body: validBody,
      answers: {
        'api-keys.create': () => ({ id: keyId, key: secret, publicId }),
      },
    });
    const answer = await routeOf('POST /api/me/tokens')(call);
    expect(answer.status).toBe(201);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.action).toBe('api-keys.create');
    expect(recorded[0]?.input).toMatchObject({ label: 'assistant', scopes: ['read'] });
    const made = recorded[0]?.input as { expiresAt: Temporal.Instant };
    expect(String(made.expiresAt)).toBe('2027-03-04T12:00:00Z');
    const body = (await answer.json()) as { token: Record<string, unknown>; secret: string };
    expect(body.secret).toBe(secret);
    expect(body.token).toMatchObject({ id: keyId, hint: '7k2q', status: 'active' });
    expect(body.token).not.toHaveProperty('secret');
  });

  test.each([
    ['a scope other than read', { ...validBody, scopes: ['write'] }],
    ['two scopes', { ...validBody, scopes: ['read', 'read'] }],
    ['no expiry', { name: 'assistant', scopes: ['read'] }],
    ['an empty name', { ...validBody, name: '   ' }],
    ['a name of 61 characters', { ...validBody, name: 'x'.repeat(61) }],
    ['an unknown member', { ...validBody, transports: ['rest'] }],
  ])('a body with %s is 400 and nothing is made', async (_, body) => {
    const { call, recorded } = callOf({ path: '/me/tokens', body });
    await expect(routeOf('POST /api/me/tokens')(call)).rejects.toMatchObject({
      status: 400,
      code: 'validation_failed',
    });
    expect(recorded).toEqual([]);
  });

  test('a person with no signed-in session is answered 401 and nothing is made', async () => {
    const { call, recorded } = callOf({
      path: '/me/tokens',
      body: validBody,
      principal: { kind: 'anonymous' },
    });
    await expect(routeOf('POST /api/me/tokens')(call)).rejects.toBeInstanceOf(ApiError);
    expect(recorded).toEqual([]);
  });
});

describe('DELETE /api/me/tokens/:id', () => {
  test('a live key is revoked and answers 204 with no second look at the list', async () => {
    const { call, recorded } = callOf({
      path: `/me/tokens/${keyId}`,
      answers: { 'api-keys.key.revoke': () => ({}) },
    });
    const answer = await routeOf('DELETE /api/me/tokens/:id')(call);
    expect(answer.status).toBe(204);
    expect(recorded.map((entry) => entry.action)).toEqual(['api-keys.key.revoke']);
    expect(recorded[0]?.input).toEqual({ id: keyId });
  });

  test("a revoked key of the person is 204 again, whatever its age: the module's get finds it", async () => {
    const { call, recorded } = callOf({
      path: `/me/tokens/${keyId}`,
      answers: {
        'api-keys.key.revoke': () => {
          throw new ApiError(404, 'not_found', 'No such key.');
        },
        'api-keys.key.get': () => ({
          list: [row({ revokedAt: Temporal.Instant.from('2026-11-01T12:00:00Z') })],
          notFound: [],
        }),
      },
    });
    const answer = await routeOf('DELETE /api/me/tokens/:id')(call);
    expect(answer.status).toBe(204);
    expect(recorded.map((entry) => entry.action)).toEqual([
      'api-keys.key.revoke',
      'api-keys.key.get',
    ]);
    expect(recorded[1]?.input).toEqual({ ids: [keyId] });
  });

  test("another person's key is 404 and the person's own list is not asked", async () => {
    const { call, recorded } = callOf({
      path: `/me/tokens/${keyId}`,
      answers: {
        'api-keys.key.revoke': () => {
          throw new ApiError(404, 'not_found', 'No such key.');
        },
        'api-keys.key.get': () => ({ list: [], notFound: [keyId] }),
      },
    });
    await expect(routeOf('DELETE /api/me/tokens/:id')(call)).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
    expect(recorded.map((entry) => entry.action)).not.toContain('api-keys.key.query');
  });

  test('an id that is not a plain UUID is 404 and the module is not asked', async () => {
    const { call, recorded } = callOf({ path: '/me/tokens/akey_01m9b3tkxaeya8wgz1sv4tzbmh' });
    await expect(routeOf('DELETE /api/me/tokens/:id')(call)).rejects.toMatchObject({
      status: 404,
    });
    expect(recorded).toEqual([]);
  });

  test('a person with no signed-in session is answered 401 and nothing is revoked', async () => {
    const { call, recorded } = callOf({
      path: `/me/tokens/${keyId}`,
      principal: { kind: 'anonymous' },
    });
    await expect(routeOf('DELETE /api/me/tokens/:id')(call)).rejects.toMatchObject({ status: 401 });
    expect(recorded).toEqual([]);
  });
});

describe('a request that carries an API key', () => {
  // The principal the key's resolver gives a key's request: a person's user, through the key and not the session.
  const keyPrincipal = { kind: 'user', subject: personId, via: 'api-keys.key' };
  test.each([
    ['GET /api/me/tokens', '/me/tokens', undefined],
    ['POST /api/me/tokens', '/me/tokens', validBody],
    ['DELETE /api/me/tokens/:id', `/me/tokens/${keyId}`, undefined],
  ] as const)(
    '%s is the signed-out answer and the module is not asked',
    async (route, path, body) => {
      const { call, recorded } = callOf({ path, body, principal: keyPrincipal });
      await expect(routeOf(route)(call)).rejects.toBe(signedOut);
      expect(recorded).toEqual([]);
    },
  );
});

describe('the route table', () => {
  test('the three owner routes are the only ones of the table', () => {
    expect([...routes.keys()].sort()).toEqual([
      'DELETE /api/me/tokens/:id',
      'GET /api/me/tokens',
      'POST /api/me/tokens',
    ]);
  });
});

describe('the body rule of POST /api/me/tokens against the contract', () => {
  const cases: readonly [string, unknown][] = [
    ['a valid body', validBody],
    ['a scope other than read', { ...validBody, scopes: ['write'] }],
    ['a missing expiry', { name: 'assistant', scopes: ['read'] }],
    ['an empty name', { ...validBody, name: '   ' }],
    ['a name of 61 characters', { ...validBody, name: 'x'.repeat(61) }],
  ];
  test.each(cases)('gives the same verdict for %s', (_, body) => {
    expect(createKeyBody.safeParse(body).success).toBe(
      createApiKeyRequestSchema.safeParse(body).success,
    );
  });
});
