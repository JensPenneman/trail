import type { HttpContext, Invoker } from '@keelwerk/core';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { mcpProtocol } from '../src/executors/mcp-protocol.ts';
import { mcpRoute } from '../src/executors/mcp-route.ts';
import type { StatusThresholds } from '../src/mcp/device-status.ts';

/* Helpers shared by the MCP tests: a fake invoker, a route with the protocol over it, and an in-process client. */
const now = Temporal.Instant.from('2026-12-04T12:00:00Z');
const clock = { now: () => now };
const origin = 'https://trail.test';
const keyId = '01900000-0000-7000-8000-0000000000a1';
const deviceId = '01900000-0000-7000-8000-0000000000d1';
const otherDeviceId = '01900000-0000-7000-8000-0000000000d2';
const strangerId = '01900000-0000-7000-8000-0000000000e9';

/** A device row as the devices action answers it. */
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

const positioned = {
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
};
const bare = { lastLocation: null, battery: null, liveTrip: null };

/** A stop and a move of one day, as the processing action keeps them (its segments, parsed). */
const segments = [
  {
    id: 's1',
    deviceId,
    kind: 'stop',
    startedAt: '2026-12-04T08:00:00.000Z',
    endedAt: '2026-12-04T09:00:00.000Z',
    durationS: 3600,
    distanceM: 0,
    mode: null,
    modeInferred: null,
    modeUser: null,
    needsReview: false,
    confidence: null,
    averageSpeed: null,
    centroid: { lat: 50.8, lon: 4.3 },
  },
  {
    id: 'm1',
    deviceId,
    kind: 'move',
    startedAt: '2026-12-04T09:00:00.000Z',
    endedAt: '2026-12-04T09:30:00.000Z',
    durationS: 1800,
    distanceM: 18000,
    mode: 'cycling',
    modeInferred: 'cycling',
    modeUser: null,
    needsReview: true,
    confidence: 0.7,
    averageSpeed: 10,
    centroid: null,
  },
];

/** A visit of the tracks action, as its rows keep it. */
const visit = (arrived: string | null, departed: string | null) => ({
  recordedAt: arrived ?? '2026-12-03T20:00:00Z',
  arrivedAt: arrived,
  departedAt: departed,
  lat: 50.8,
  lon: 4.3,
  accuracy: 10,
});

/** The answers of the fake invoker: a person's two devices, changed by a test where it needs to. */
function answersOf(devices: unknown[]): Record<string, (input: never) => unknown> {
  return {
    'devices.listDevices': () => ({ timeZone: 'Europe/Brussels', devices }),
    'processing.deviceMode': () => ({
      mode: JSON.stringify({
        override: null,
        current: {
          mode: 'walking',
          setByUser: false,
          since: '2026-12-04T11:50:00Z',
          segmentId: null,
        },
      }),
    }),
    'processing.timeline': () => ({ items: JSON.stringify(segments), pending: true }),
    'tracks.rawVisits': () => ({
      visits: JSON.stringify([
        visit('2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z'),
        visit(null, null),
      ]),
    }),
  };
}

const defaultDevices = [
  row(deviceId, 'Ada‮phone\nkey', positioned),
  row(otherDeviceId, 'Ada tablet', bare),
];

/** The fake invoker: answers the actions, records each call with its carrier's transport. */
function fakeInvoker(answers: Record<string, (input: never) => unknown>) {
  const calls: { action: string; transport: string; input: unknown }[] = [];
  const invoker = {
    invoke: (call: { action: string; input: never; carrier: { transport: string } }) => {
      calls.push({ action: call.action, transport: call.carrier.transport, input: call.input });
      const answer = answers[call.action];
      return Promise.resolve(
        answer === undefined
          ? { ok: false, error: { code: 'unknown' } }
          : { ok: true, value: answer(call.input) },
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

const silentLog = { error: () => undefined };

/** The route, as the mount has it, with the protocol over the fake invoker; `log` takes what it logs. */
function route(
  invoker: Invoker,
  log: { error: (...args: unknown[]) => void } = silentLog,
  thresholds: StatusThresholds = { liveMinutes: 15, staleHours: 12 },
) {
  return mcpRoute({
    allowedOrigins: [origin],
    clock,
    log: log as never,
    serve: mcpProtocol(invoker, log as never, clock, thresholds),
  });
}

/** A client whose requests go to the route in process, with the key in the header. */
function clientOver(
  handler: (request: Request, ctx: HttpContext) => Promise<Response>,
  negotiation: 'auto' | 'legacy' = 'auto',
) {
  const fetch = (input: string | URL | Request, init?: RequestInit) =>
    handler(new Request(input, init), keyCaller());
  const transport = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
    fetch,
    requestInit: { headers: { authorization: 'Bearer kwk_made_up', origin } },
  });
  const client = new Client(
    { name: 'test-client', version: '1.0.0' },
    { versionNegotiation: { mode: negotiation } },
  );
  return { client, transport };
}

/** A connected client over fake answers, for one test. */
async function connected(
  devices: unknown[] = defaultDevices,
  extra: Record<string, (input: never) => unknown> = {},
  log?: { error: (...args: unknown[]) => void },
) {
  const fake = fakeInvoker({ ...answersOf(devices), ...extra });
  const { client, transport } = clientOver(route(fake.invoker, log));
  await client.connect(transport);
  return { client, calls: fake.calls };
}

/** The text of an error answer, or of the first text of a result. */
const textOf = (result: { content: unknown }) =>
  (result.content as { type: string; text: string }[])[0]?.text;

export {
  answersOf,
  bare,
  clientOver,
  connected,
  defaultDevices,
  deviceId,
  fakeInvoker,
  keyCaller,
  origin,
  otherDeviceId,
  positioned,
  route,
  row,
  strangerId,
  textOf,
  visit,
};
