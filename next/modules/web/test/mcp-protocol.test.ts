import { listDevicesOutputSchema } from '@trail/contracts/mcp';
import { describe, expect, test } from 'vitest';
import {
  answersOf,
  clientOver,
  connected,
  defaultDevices,
  deviceId,
  fakeInvoker,
  keyCaller,
  origin,
  otherDeviceId,
  route,
  textOf,
} from './mcp-kit.ts';

/*
 * The protocol of `/mcp` through the library client, in process (see mcp-kit.ts). The whole app is in apps/trail/test/mcp-*.test.ts.
 */

describe('the protocol through the library client', () => {
  test('a 2026-07-28 client discovers the server and lists exactly the four tools', async () => {
    const fake = fakeInvoker(answersOf(defaultDevices));
    const { client, transport } = clientOver(route(fake.invoker));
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
  test('a 2025-11-25 client completes the stateless handshake and lists the same tools', async () => {
    const fake = fakeInvoker(answersOf(defaultDevices));
    const { client, transport } = clientOver(route(fake.invoker), 'legacy');
    await client.connect(transport);
    expect(client.getProtocolEra()).toBe('legacy');
    expect(client.getNegotiatedProtocolVersion()).toBe('2025-11-25');
    expect((await client.listTools()).tools).toHaveLength(4);
    await client.close();
  });
  test('the server says its tools do not change: listChanged is false on both legs', async () => {
    for (const negotiation of ['auto', 'legacy'] as const) {
      const fake = fakeInvoker(answersOf(defaultDevices));
      const { client, transport } = clientOver(route(fake.invoker), negotiation);
      await client.connect(transport);
      expect(client.getServerCapabilities()?.tools?.listChanged, negotiation).toBe(false);
      await client.close();
    }
  });
  test('list_devices answers the contract, cleaned names included, through the actions as the mcp carrier', async () => {
    const { client, calls } = await connected();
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
    expect(parsed.devices[1]).toMatchObject({ lastPositionAt: null, battery: null });
    expect(textOf(result)).toBe('2 devices.');
    expect(calls.map((call) => call.transport)).toEqual(['mcp']);
    await client.close();
  });
  test('a body whose method disagrees with the MCP header is the library’s 400 with -32020', async () => {
    const fake = fakeInvoker(answersOf(defaultDevices));
    const handler = route(fake.invoker);
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/list',
      params: {
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'x', version: '1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    });
    const answer = await handler(
      new Request(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
        },
        body,
      }),
      keyCaller(),
    );
    expect(answer.status).toBe(400);
    expect(JSON.parse(await answer.text()).error.code).toBe(-32020);
  });

  test('a failed tool logs its error class and the request id only: no name, coordinate or key', async () => {
    const lines: unknown[][] = [];
    const log = { error: (...args: unknown[]) => void lines.push(args) };
    const { client } = await connected(
      defaultDevices,
      {
        'processing.deviceMode': () => {
          throw new TypeError('Adaphone key at 50.85,4.35 with kwk_made_up');
        },
      },
      log,
    );
    const result = await client.callTool({
      name: 'get_current_location',
      arguments: { device: deviceId },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain('Adaphone');
    expect(lines).toHaveLength(1);
    const [message, fields] = lines[0] as [string, Record<string, unknown>];
    expect(message).toBe('The tool call failed.');
    expect(Object.keys(fields).sort()).toEqual(['error', 'requestId']);
    expect(fields.error).toBe('TypeError');
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('Adaphone');
    expect(logged).not.toContain('50.85');
    expect(logged).not.toContain(deviceId);
    expect(logged).not.toContain('kwk_');
    await client.close();
  });
});
