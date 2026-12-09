import { deviceStatus } from '@trail/contracts/deviceStatus';
import { describe, expect, test } from 'vitest';
import { mcpProtocol } from '../src/executors/mcp-protocol.ts';
import { mcpRoute } from '../src/executors/mcp-route.ts';
import { type StatusThresholds, statusOf } from '../src/mcp/device-status.ts';
import { answersOf, bare, clientOver, deviceId, fakeInvoker, origin, row } from './mcp-kit.ts';

/*
 * The device status of `list_devices` holds the rule and the thresholds of the dashboard's status
 * (packages/contracts/src/deviceStatus.ts): the copy in the MCP code is checked against the contract here.
 */

const now = Temporal.Instant.from('2026-12-04T12:00:00Z');
const clock = { now: () => now };
const defaults: StatusThresholds = { liveMinutes: 15, staleHours: 12 };
const silentLog = { error: () => undefined };

/** The status of a last upload `ageMs` before now, by the MCP copy and by the contract's rule. */
function both(ageMs: number, thresholds: StatusThresholds) {
  const lastSeen = now.subtract({ milliseconds: ageMs });
  return {
    mcp: statusOf(lastSeen, now, thresholds),
    contract: deviceStatus(lastSeen.toString(), new Date(now.epochMilliseconds), thresholds),
  };
}

describe('the device status of the tool is the dashboard’s rule', () => {
  test('equal to the contract at both thresholds, on each side of each boundary', () => {
    for (const thresholds of [
      defaults,
      { liveMinutes: 1, staleHours: 1 },
      { liveMinutes: 1440, staleHours: 720 },
    ]) {
      const liveMs = thresholds.liveMinutes * 60_000;
      const idleMs = thresholds.staleHours * 3_600_000;
      for (const ageMs of [
        0,
        1,
        liveMs - 1,
        liveMs,
        liveMs + 1,
        idleMs - 1,
        idleMs,
        idleMs + 1,
        2 * idleMs,
      ]) {
        const answer = both(ageMs, thresholds);
        expect(answer.mcp, `${ageMs} ms at ${JSON.stringify(thresholds)}`).toBe(answer.contract);
      }
    }
  });

  test('a device never uploaded is never on both', () => {
    expect(statusOf(null, now, defaults)).toBe('never');
    expect(deviceStatus(null, new Date(now.epochMilliseconds), defaults)).toBe('never');
  });

  test('a changed setting changes the answer of list_devices', async () => {
    const cases: [string, StatusThresholds, string][] = [
      ['2026-12-04T11:50:00Z', defaults, 'live'],
      ['2026-12-04T11:50:00Z', { liveMinutes: 9, staleHours: 12 }, 'idle'],
      ['2026-12-04T11:50:00Z', { liveMinutes: 10, staleHours: 12 }, 'live'],
      ['2026-12-04T10:59:00Z', defaults, 'idle'],
      ['2026-12-04T10:59:00Z', { liveMinutes: 15, staleHours: 1 }, 'stale'],
      ['2026-12-04T10:59:00Z', { liveMinutes: 15, staleHours: 2 }, 'idle'],
    ];
    for (const [lastSeenAt, thresholds, expected] of cases) {
      const device = { ...row(deviceId, 'Ada phone', bare), lastSeenAt };
      const fake = fakeInvoker(answersOf([device]));
      const handler = mcpRoute({
        allowedOrigins: [origin],
        clock,
        log: silentLog as never,
        serve: mcpProtocol(fake.invoker, silentLog as never, clock, thresholds),
      });
      const { client, transport } = clientOver(handler);
      await client.connect(transport);
      const result = await client.callTool({ name: 'list_devices', arguments: {} });
      await client.close();
      const [listed] = (result.structuredContent as { devices: { status: string }[] }).devices;
      expect(listed?.status, `${lastSeenAt} ${JSON.stringify(thresholds)}`).toBe(expected);
    }
  });
});
