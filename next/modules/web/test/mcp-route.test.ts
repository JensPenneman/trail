import type { HttpContext } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { mcpRoute } from '../src/executors/mcp-route.ts';
import { mcpLimits } from '../src/mcp/limits.ts';
import { body, clockAt, ctxOf, json, origin, post, routeWith } from './mcp-route-kit.ts';

const mostBodyBytes = mcpLimits.bodyBytes;

/*
 * The checks of `POST /mcp` before the protocol, with the protocol replaced by a stub that answers 200.
 * The whole chain, a real key and the library's answers are in apps/trail/test/mcp-*.test.ts.
 */

const otherKeyId = '01900000-0000-7000-8000-0000000000a2';
describe('the checks before the protocol', () => {
  test('GET, DELETE, PUT and a bare OPTIONS are 405 with Allow: POST', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    for (const method of ['GET', 'DELETE', 'PUT', 'OPTIONS']) {
      const answer = await route(new Request(`${origin}/mcp`, { method }), ctxOf());
      expect(answer.status, method).toBe(405);
      expect(answer.headers.get('allow'), method).toBe('POST');
      expect(answer.headers.get('cache-control')).toBe('no-store');
    }
    expect(served).toEqual([]);
  });

  test("an Origin that is present and not the dashboard's is 403; no Origin passes", async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    for (const value of [
      'https://evil.example',
      'null',
      'https://trail.test.evil.example',
      'https://trail.test/x',
    ]) {
      const answer = await route(post({ origin: value }), ctxOf());
      expect(answer.status, value).toBe(403);
    }
    expect(served).toEqual([]);
    const native = new Request(`${origin}/mcp`, { method: 'POST', headers: json, body });
    expect((await route(native, ctxOf())).status).toBe(200);
  });

  test('no key, a cookie session and an anonymous caller are 401 with WWW-Authenticate', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const callers = [
      ctxOf({ via: 'auth.session', ref: { resolver: 'auth.session', principalId: 'owner' } }),
      ctxOf({ via: 'core.anonymous', ref: null }),
      ctxOf({ via: 'api-keys.key', ref: null }),
    ];
    for (const caller of callers) {
      const answer = await route(post(), caller);
      expect(answer.status).toBe(401);
      expect(answer.headers.get('www-authenticate')).toBe('Bearer realm="trail"');
    }
    expect(served).toEqual([]);
  });

  test('a key is served; the query string is never read, so a key in it is no key', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    expect((await route(post({}, body, '/mcp?token=kwk_x'), ctxOf())).status).toBe(200);
    expect(served).toEqual([body]);
    const anonymous = ctxOf({ via: 'core.anonymous', ref: null });
    expect((await route(post({}, body, '/mcp?token=kwk_x'), anonymous)).status).toBe(401);
  });

  test('call 61 within a minute is 429 with Retry-After; the next minute starts again', async () => {
    const { state, clock } = clockAt('2026-12-04T12:00:00Z');
    const { route } = routeWith(clock);
    for (let call = 1; call <= 60; call += 1) {
      expect((await route(post(), ctxOf())).status, `call ${call}`).toBe(200);
    }
    const refused = await route(post(), ctxOf());
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    // Another key has its own budget.
    expect(
      (
        await route(
          post(),
          ctxOf({ ref: { resolver: 'api-keys.key', principalId: 'owner', keyId: otherKeyId } }),
        )
      ).status,
    ).toBe(200);
    state.at = state.at.add({ seconds: 61 });
    expect((await route(post(), ctxOf())).status).toBe(200);
  });

  test('a Content-Type that is not JSON, a body that is not JSON, or an encoded body is 415', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const plain = new Request(`${origin}/mcp`, {
      method: 'POST',
      headers: { origin, 'content-type': 'text/plain' },
      body,
    });
    expect((await route(plain, ctxOf())).status).toBe(415);
    // The header says JSON, the bytes are not: the protocol never sees them.
    expect((await route(post({}, 'not json'), ctxOf())).status).toBe(415);
    expect((await route(post({}, '{"jsonrpc":'), ctxOf())).status).toBe(415);
    const encoded = post({ 'content-encoding': 'gzip' });
    expect((await route(encoded, ctxOf())).status).toBe(415);
    expect(served).toEqual([]);
  });

  test('a body over 64 KiB is 413, one of exactly 64 KiB is served', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const head = '{"jsonrpc":"2.0","id":1,"method":"tools/list","pad":"';
    const tail = '"}';
    const padded = (size: number) => head + 'x'.repeat(size - head.length - tail.length) + tail;
    const exact = padded(mostBodyBytes);
    expect(new TextEncoder().encode(exact).byteLength).toBe(mostBodyBytes);
    expect((await route(post({}, exact), ctxOf())).status).toBe(200);
    const over = padded(mostBodyBytes + 1024);
    expect((await route(post({}, over), ctxOf())).status).toBe(413);
    // No Content-Length header: the same limit holds as the body arrives.
    const streamed = new Request(`${origin}/mcp`, {
      method: 'POST',
      headers: { ...json, origin },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(over));
          controller.close();
        },
      }),
      duplex: 'half',
    } as RequestInit);
    expect((await route(streamed, ctxOf())).status).toBe(413);
    expect(served).toHaveLength(1);
  });

  test('a batch (an array) is 400, and nothing reaches the protocol', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const batch = JSON.stringify([JSON.parse(body), JSON.parse(body)]);
    expect((await route(post({}, batch), ctxOf())).status).toBe(400);
    expect(served).toEqual([]);
  });

  test('a path under /mcp other than /mcp is 404', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route } = routeWith(clock);
    const other = ctxOf();
    expect((await route(post(), { ...other, path: '/other' } as HttpContext)).status).toBe(404);
  });

  test('the protocol gets no credentials: no Authorization or Cookie, the other headers as sent', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const seen: Headers[] = [];
    const route = mcpRoute({
      allowedOrigins: [origin],
      clock,
      log: { error: () => undefined } as never,
      serve: async (request) => {
        seen.push(request.headers);
        return new Response('served', { status: 200 });
      },
    });
    const answer = await route(
      post({
        authorization: 'Bearer kwk_secret',
        cookie: 'session=secret',
        'mcp-protocol-version': '2025-11-25',
        'mcp-session-id': 'session-1',
      }),
      ctxOf(),
    );
    expect(answer.status).toBe(200);
    const [headers] = seen;
    expect(headers?.has('authorization')).toBe(false);
    expect(headers?.has('cookie')).toBe(false);
    expect(headers?.get('content-type')).toBe('application/json');
    expect(headers?.get('accept')).toBe('application/json, text/event-stream');
    expect(headers?.get('mcp-protocol-version')).toBe('2025-11-25');
    expect(headers?.get('mcp-session-id')).toBe('session-1');
  });

  test('an unexpected failure is the fixed 500 and logs the error class only', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const logged: unknown[] = [];
    const route = mcpRoute({
      allowedOrigins: [origin],
      clock,
      log: { error: (...args: unknown[]) => logged.push(args) } as never,
      serve: () => Promise.reject(new TypeError('secret 01900000 Ada')),
    });
    const answer = await route(post(), ctxOf());
    expect(answer.status).toBe(500);
    const text = await answer.text();
    expect(text).not.toContain('secret');
    expect(JSON.stringify(logged)).toContain('TypeError');
    expect(JSON.stringify(logged)).not.toContain('Ada');
  });
});
