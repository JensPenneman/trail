import type { HttpContext } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { mcpRoute } from '../src/executors/mcp-route.ts';
import { mcpLimits } from '../src/mcp/limits.ts';

const mostBodyBytes = mcpLimits.bodyBytes;

/*
 * The checks of `POST /mcp` before the protocol, with the protocol replaced by a stub that answers 200.
 * The whole chain, a real key and the library's answers are in apps/trail/test/mcp-*.test.ts.
 */

const origin = 'https://trail.test';
const keyId = '01900000-0000-7000-8000-0000000000a1';
const otherKeyId = '01900000-0000-7000-8000-0000000000a2';
const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
const json = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

/** A clock that stands still unless the test moves it. */
function clockAt(start: string) {
  const state = { at: Temporal.Instant.from(start) };
  return { state, clock: { now: () => state.at } };
}

/** A caller of the route: a key principal unless the test names another principal. */
function ctxOf(principal: Partial<{ via: string; ref: unknown }> = {}): HttpContext {
  return {
    session: {
      principal: {
        via: 'api-keys.key',
        ref: { resolver: 'api-keys.key', principalId: 'owner', keyId },
        ...principal,
      },
    },
    carrier: { transport: 'web' },
    requestId: '01900000-0000-7000-8000-0000000000ff',
    path: '/',
    signal: new AbortController().signal,
  } as unknown as HttpContext;
}

/** The route, its protocol replaced by an answer of 200 that records each call it gets. */
function routeWith(clock: { now: () => Temporal.Instant }, origins = [origin]) {
  const served: string[] = [];
  const logged: unknown[] = [];
  const route = mcpRoute({
    allowedOrigins: origins,
    clock,
    log: {
      error: (...args: unknown[]) => logged.push(args),
      warn: () => undefined,
      info: () => undefined,
      debug: () => undefined,
    } as never,
    serve: async (request) => {
      served.push(await request.text());
      return new Response('served', { status: 200 });
    },
  });
  return { route, served, logged };
}

const post = (headers: Record<string, string> = {}, text: string = body, path = '/mcp') =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { ...json, origin, ...headers },
    body: text,
  });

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

/** The fixed JSON-RPC error of a refusal: no id from the caller, the text fixed. */
const refusedBody = (code: number, message: string) => ({
  jsonrpc: '2.0',
  id: null,
  error: { code, message },
});
const notAllowed = refusedBody(-32601, 'The method is not available on this endpoint.');
const noMethod = refusedBody(-32600, 'The request names no method.');
const notATool = refusedBody(-32602, 'The tool is not one of the four of this endpoint.');

describe('the methods and tools the endpoint serves', () => {
  test('a method outside the seven is refused with the fixed -32601 and never served', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const methods = [
      'subscriptions/listen',
      'resources/list',
      'prompts/list',
      'logging/setLevel',
      'completion/complete',
      'sampling/createMessage',
      'made/up',
      '',
    ];
    for (const method of methods) {
      const text = JSON.stringify({ jsonrpc: '2.0', id: 9, method });
      const answer = await route(post({}, text), ctxOf());
      expect(answer.status, method).toBe(400);
      expect(answer.headers.get('content-type'), method).toBe('application/json');
      expect(await answer.json(), method).toEqual(notAllowed);
    }
    expect(served).toEqual([]);
  });

  test('a subscriptions/listen with the Accept header of a streaming client is a JSON refusal', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const listen = JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'subscriptions/listen',
      params: { notifications: { toolsListChanged: true } },
    });
    const answer = await route(
      post({ accept: 'application/json, text/event-stream' }, listen),
      ctxOf(),
    );
    expect(answer.status).toBe(400);
    expect(answer.headers.get('content-type')).toBe('application/json');
    expect(await answer.json()).toEqual(notAllowed);
    expect(served).toEqual([]);
  });

  test('a body with no method is refused with the fixed -32600; a body that is not an object too', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    for (const text of [
      '{"jsonrpc":"2.0","id":1}',
      '{"jsonrpc":"2.0","id":1,"result":{}}',
      '5',
      'null',
    ]) {
      const answer = await route(post({}, text), ctxOf());
      expect(answer.status, text).toBe(400);
      expect(await answer.json(), text).toEqual(noMethod);
    }
    expect(served).toEqual([]);
  });

  test('the methods of the endpoint other than tools/call are served', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const methods = [
      'initialize',
      'notifications/initialized',
      'notifications/cancelled',
      'ping',
      'server/discover',
      'tools/list',
    ];
    for (const method of methods) {
      const text = JSON.stringify({ jsonrpc: '2.0', id: 1, method });
      expect((await route(post({}, text), ctxOf())).status, method).toBe(200);
    }
    expect(served).toHaveLength(methods.length);
  });

  test('a tools/call of one of the four tools is served; any other name is refused with the fixed -32602', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    const { route, served } = routeWith(clock);
    const call = (name: unknown) =>
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } });
    for (const name of ['list_devices', 'get_current_location', 'get_timeline', 'get_visits']) {
      expect((await route(post({}, call(name)), ctxOf())).status, name).toBe(200);
    }
    const marker = `MARKERWORD${'x'.repeat(200 - 10)}`;
    const made = await route(post({}, call(marker)), ctxOf());
    expect(made.status).toBe(400);
    const text = await made.text();
    expect(JSON.parse(text)).toEqual(notATool);
    expect(text).not.toContain('MARKERWORD');
    for (const name of [undefined, 7, '']) {
      const answer = await route(post({}, call(name)), ctxOf());
      expect(answer.status, String(name)).toBe(400);
      expect(await answer.json(), String(name)).toEqual(notATool);
    }
    expect(served).toHaveLength(4);
  });
});

describe('the request the protocol gets', () => {
  test('it aborts with the incoming call: the caller leaving stops the protocol too', async () => {
    const { clock } = clockAt('2026-12-04T12:00:00Z');
    let seen: AbortSignal | undefined;
    const route = mcpRoute({
      allowedOrigins: [origin],
      clock,
      log: { error: () => undefined } as never,
      serve: async (request) => {
        seen = request.signal;
        return new Response('served', { status: 200 });
      },
    });
    const controller = new AbortController();
    const ctx = { ...ctxOf(), signal: controller.signal } as HttpContext;
    await route(post(), ctx);
    expect(seen?.aborted).toBe(false);
    controller.abort();
    expect(seen?.aborted).toBe(true);
  });
});
