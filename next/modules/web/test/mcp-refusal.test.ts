import type { HttpContext } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { mcpRoute } from '../src/executors/mcp-route.ts';
import { clockAt, ctxOf, origin, post, routeWith } from './mcp-route-kit.ts';

/* The methods and tools the route refuses before the protocol, and the abort signal it passes on. */

/** The fixed JSON-RPC error of a refusal: no id from the caller, the text fixed. */
const refusedBody = (code: number, message: string) => ({
  jsonrpc: '2.0',
  id: null,
  error: { code, message },
});
const notAllowed = refusedBody(-32601, 'The method is not available on this endpoint.');
const noMethod = refusedBody(-32600, 'The request names no method.');
const unknownTool = refusedBody(-32602, 'The tool is not one of the four of this endpoint.');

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
    expect(JSON.parse(text)).toEqual(unknownTool);
    expect(text).not.toContain('MARKERWORD');
    for (const name of [undefined, 7, '']) {
      const answer = await route(post({}, call(name)), ctxOf());
      expect(answer.status, String(name)).toBe(400);
      expect(await answer.json(), String(name)).toEqual(unknownTool);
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
