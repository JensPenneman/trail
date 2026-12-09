import { describe, expect, test } from 'vitest';
import { passkeyLinkRoutes } from '../src/executors/passkey-link-route.ts';

/** A clock that stands still: the link is read at one moment. */
const clock = { now: () => Temporal.Instant.from('2026-12-09T12:00:00Z') };

/** A call of a link route with the given body, its path holding a token that must not be read; each module call is recorded. */
const linkCall = (body: unknown, calls: string[]) =>
  ({
    ctx: {
      path: '/auth/link/pkl_path_only',
      carrier: { connection: { remote: { address: '198.51.100.7' } } },
    },
    request: new Request('https://trail.test/api/auth/link', { method: 'POST' }),
    body,
    invoke: async (action: string) => {
      calls.push(action);
      return { subject: 'a1'.repeat(16), expiresAt: clock.now().add({ minutes: 15 }) };
    },
  }) as never;

describe('the passkey link routes take the token from the body', () => {
  test('exactly the two POST routes are mounted: no route holds a token in its path', () => {
    const keys = [...passkeyLinkRoutes(clock).routes.keys()].sort();
    expect(keys).toEqual(['POST /api/auth/link', 'POST /api/auth/link/start']);
  });

  test('a link request with no body is 400, names no value, uses nothing and holds no referrer', async () => {
    const route = passkeyLinkRoutes(clock).routes.get('POST /api/auth/link');
    if (route === undefined) throw new Error('the link check is not mounted');
    const calls: string[] = [];
    const answer = await route(linkCall(undefined, calls));
    const text = await answer.text();
    expect(answer.status).toBe(400);
    expect(text).not.toContain('pkl_path_only');
    expect(calls).toEqual([]);
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer');
  });

  test('a token of 257 characters in the body is 400 and uses nothing', async () => {
    const route = passkeyLinkRoutes(clock).routes.get('POST /api/auth/link/start');
    if (route === undefined) throw new Error('the link start is not mounted');
    const calls: string[] = [];
    const answer = await route(linkCall({ token: 'x'.repeat(257) }, calls));
    expect(answer.status).toBe(400);
    expect(calls).toEqual([]);
  });
});
