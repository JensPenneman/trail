import type { HttpContext, Invoker } from '@keelwerk/core';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { listDevicesOutputSchema } from '@trail/contracts/mcp';
import { describe, expect, test } from 'vitest';
import { mcpProtocol } from '../src/executors/mcp-protocol.ts';
import { mcpRoute } from '../src/executors/mcp-route.ts';

/*
 * The protocol of `/mcp` through the library's own client, in process: the client's fetch calls the
 * route, the route calls the library's handler, and the actions are answered by a fake invoker. The
 * whole app (real keys, the rules, the listener) is in apps/trail/test/mcp-*.test.ts.
 */

const now = Temporal.Instant.from('2026-12-04T12:00:00Z');
const clock = { now: () => now };
const origin = 'https://trail.test';
const keyId = '01900000-0000-7000-8000-0000000000a1';
const deviceId = '01900000-0000-7000-8000-0000000000d1';
const otherDeviceId = '01900000-0000-7000-8000-0000000000d2';

/** A device row as the devices action answers it: made up, with a cache of the newest data. */
const row = (id: string, name: string, cache: unknown) => ({
  id,
  name,
  app: 'overland',
  deviceKey: 'key',
  tokenHint: 'abcd',
  alertsEnabled: true,
  createdAt: '2026-01-02T10:00:00Z',
  lastSeenAt: '2026-12-04T11:59:00Z',
  cache: JSON.stringify(cache),
  pointsTotal: 10,
});

/** Two devices of one made-up person: the first has a name that holds a line break and a bidi mark. */
const answers: Record<string, unknown> = {
  'devices.listDevices': {
    timeZone: 'Europe/Brussels',
    devices: [
      row(deviceId, 'Ada‮phone\nkey', {
        lastLocation: {
          lat: 50.85,
          lon: 4.35,
          recordedAt: '2026-12-04T11:58:00Z',
          accuracy: 5,
          speed: 1.5,
          altitude: 12,
          course: 90,
          motion: ['walking'],
        },
        battery: { level: 0.8, state: 'charging', recordedAt: '2026-12-04T11:58:00Z' },
        liveTrip: null,
      }),
      row(otherDeviceId, 'Ada tablet', { lastLocation: null, battery: null, liveTrip: null }),
    ],
  },
};

/** The fake invoker: answers the actions above, records each call and its carrier's transport. */
function fakeInvoker() {
  const calls: { action: string; transport: string }[] = [];
  const invoker = {
    invoke: (call: { action: string; carrier: { transport: string } }) => {
      calls.push({ action: call.action, transport: call.carrier.transport });
      const value = answers[call.action];
      return Promise.resolve(
        value === undefined ? { ok: false, error: { code: 'unknown' } } : { ok: true, value },
      );
    },
  } as unknown as Invoker;
  return { invoker, calls };
}

/** A caller of the route: the key's own principal, through its resolver. */
function keyCaller(): HttpContext {
  return {
    session: {
      principal: {
        via: 'api-keys.key',
        ref: { resolver: 'api-keys.key', principalId: 'owner', keyId },
      },
    },
    carrier: { transport: 'web' },
    requestId: '01900000-0000-7000-8000-0000000000ff',
    path: '/',
    signal: new AbortController().signal,
  } as unknown as HttpContext;
}

/** The route, as the mount has it, with the protocol of the fake invoker. */
function route(invoker: Invoker) {
  const logged: unknown[] = [];
  return mcpRoute({
    allowedOrigins: [origin],
    clock,
    log: { error: (...args: unknown[]) => logged.push(args), warn: () => undefined } as never,
    serve: mcpProtocol(invoker, { error: () => undefined } as never, clock),
  });
}

/** A client whose requests go to the route in process, with the key in the header. */
function clientOver(
  handler: (request: Request, ctx: HttpContext) => Promise<Response>,
  negotiation: 'auto' | 'legacy' = 'auto',
) {
  const sent: { method: string; headers: Record<string, string> }[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    sent.push({ method: request.method, headers: Object.fromEntries(request.headers) });
    return handler(request, keyCaller());
  };
  const transport = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
    fetch,
    requestInit: { headers: { authorization: 'Bearer kwk_made_up', origin } },
  });
  const client = new Client(
    { name: 'test-client', version: '1.0.0' },
    { versionNegotiation: { mode: negotiation } },
  );
  return { client, transport, sent };
}

describe('the protocol through the library client', () => {
  test('a 2026-07-28 client discovers the server and lists exactly the four tools', async () => {
    const { invoker } = fakeInvoker();
    const { client, transport } = clientOver(route(invoker));
    await client.connect(transport);
    expect(client.getProtocolEra()).toBe('modern');
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
      'get_current_location',
      'get_timeline',
      'get_visits',
      'list_devices',
    ]);
    for (const tool of listed.tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.outputSchema, tool.name).toBeDefined();
    }
    await client.close();
  });

  test('list_devices answers the contract, cleaned names included', async () => {
    const { invoker, calls } = fakeInvoker();
    const { client, transport } = clientOver(route(invoker));
    await client.connect(transport);
    const result = await client.callTool({ name: 'list_devices', arguments: {} });
    expect(result.isError).not.toBe(true);
    const parsed = listDevicesOutputSchema.parse(result.structuredContent);
    expect(parsed.devices.map((device) => device.id)).toEqual([deviceId, otherDeviceId]);
    expect(parsed.devices[0]).toMatchObject({
      name: 'Adaphone key',
      app: 'overland',
      status: 'live',
      lastSeenAt: '2026-12-04T12:59:00+01:00',
      lastPositionAt: '2026-12-04T12:58:00+01:00',
      battery: { levelPercent: 80, state: 'charging' },
      liveTrip: null,
    });
    expect(parsed.devices[1]).toMatchObject({
      status: 'live',
      lastPositionAt: null,
      battery: null,
    });
    expect(result.content).toEqual([{ type: 'text', text: '2 devices.' }]);
    expect(calls).toEqual([{ action: 'devices.listDevices', transport: 'mcp' }]);
    await client.close();
  });

  test('a 2025-11-25 client completes the stateless handshake and lists the same tools', async () => {
    const { invoker } = fakeInvoker();
    const { client, transport } = clientOver(route(invoker), 'legacy');
    await client.connect(transport);
    expect(client.getProtocolEra()).toBe('legacy');
    expect(client.getNegotiatedProtocolVersion()).toBe('2025-11-25');
    const listed = await client.listTools();
    expect(listed.tools).toHaveLength(4);
    await client.close();
  });
});
