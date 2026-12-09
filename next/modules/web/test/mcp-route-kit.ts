import type { HttpContext } from '@keelwerk/core';
import { mcpRoute } from '../src/executors/mcp-route.ts';

/* Helpers of the route tests: a caller, a clock that stands still, the route with a stub protocol. */

export const origin = 'https://trail.test';
export const keyId = '01900000-0000-7000-8000-0000000000a1';
export const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
export const json = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

/** A clock that stands still unless the test moves it. */
export function clockAt(start: string) {
  const state = { at: Temporal.Instant.from(start) };
  return { state, clock: { now: () => state.at } };
}

/** A caller of the route: a key principal unless the test names another principal. */
export function ctxOf(principal: Partial<{ via: string; ref: unknown }> = {}): HttpContext {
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
export function routeWith(clock: { now: () => Temporal.Instant }, origins = [origin]) {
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

export const post = (headers: Record<string, string> = {}, text: string = body, path = '/mcp') =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { ...json, origin, ...headers },
    body: text,
  });
