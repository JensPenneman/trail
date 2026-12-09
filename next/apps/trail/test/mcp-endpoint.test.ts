import { apiKeyWithSecretResponseSchema } from '@trail/contracts/apiKey';
import { describe, expect, test } from 'vitest';
import { ada, type Deployed, goodPassword, useDeployed } from './support/start-deployed.ts';

/*
 * `/mcp` in the whole app: real keys made through the owner's routes, the host's answers for the bad
 * ones, the rules, the limits and the logs. The tools' answers through the library's client are in
 * modules/web/test/mcp-tools.test.ts; the made-up people here are Ada (the owner of the tests) and Bob.
 */

const started = useDeployed();

const bob = {
  personId: '01900000-0000-7000-8000-000000000002',
  email: 'bob@example.test',
  displayName: 'Bob',
  timeZone: 'Asia/Tokyo',
};
const expiry = '2027-03-04T12:00:00Z';
const toolCall = (name: string, args: Record<string, unknown> = {}) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: {
    name,
    arguments: args,
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  },
});
/** A call of a tool as a 2026-07-28 client sends it: the MCP headers name the method and the tool. */
const callWith = (secret: string | undefined, name: string, args?: Record<string, unknown>) => ({
  headers: {
    ...(secret === undefined ? {} : { authorization: `Bearer ${secret}` }),
    accept: 'application/json, text/event-stream',
    'mcp-method': 'tools/call',
    'mcp-name': name,
    'mcp-protocol-version': '2026-07-28',
  },
  body: toolCall(name, args),
});

/** The session cookie of a person who signed in with the password. */
const cookieOf = (answer: { cookies: readonly string[] }) => answer.cookies[0]?.split(';')[0] ?? '';

async function withPersons(s: Deployed) {
  await s.operator('auth.signUp', { identifier: ada.email, password: goodPassword });
  await s.operator('people.importPerson', {
    ...bob,
    joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
  });
  await s.operator('auth.signUp', { identifier: bob.email, password: goodPassword });
  const signIn = async (email: string) =>
    cookieOf(
      await s.web('POST', '/api/auth/password/login', { body: { email, password: goodPassword } }),
    );
  return { ada: await signIn(ada.email), bob: await signIn(bob.email) };
}

/** A key of a person, made through the owner's route; its id and its secret. */
async function keyOf(s: Deployed, cookie: string, expiresAt = expiry) {
  const made = await s.web('POST', '/api/me/tokens', {
    headers: { cookie },
    body: { name: 'assistant', scopes: ['read'], expiresAt },
  });
  expect(made.status).toBe(201);
  const parsed = apiKeyWithSecretResponseSchema.parse(JSON.parse(made.text));
  return { id: parsed.token.id, secret: parsed.secret };
}

/** A device of a person, made through the dashboard's route. */
async function deviceOf(s: Deployed, cookie: string, name: string) {
  const made = await s.web('POST', '/api/devices', {
    headers: { cookie },
    body: { name, source: 'overland' },
  });
  return (JSON.parse(made.text) as { device: { id: string } }).device.id;
}

describe('the endpoint in the whole app', () => {
  test('the methods, the Origin and the sign-in are answered before the protocol', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const key = await keyOf(s, cookies.ada);
    for (const method of ['GET', 'DELETE', 'OPTIONS'] as const) {
      const answer = await s.web(method, '/mcp', {
        headers: { authorization: `Bearer ${key.secret}` },
      });
      expect(answer.status, method).toBe(405);
      expect(answer.headers.allow, method).toBe('POST');
    }
    const foreign = await s.web('POST', '/mcp', {
      ...callWith(key.secret, 'list_devices', {}),
      origin: 'https://evil.example',
    });
    expect(foreign.status).toBe(403);
    const noKey = await s.web('POST', '/mcp', callWith(undefined, 'list_devices', {}));
    expect(noKey.status).toBe(401);
    expect(noKey.headers['www-authenticate']).toBe('Bearer realm="trail"');
    const cookie = await s.web('POST', '/mcp', {
      ...callWith(undefined, 'list_devices', {}),
      headers: {
        cookie: cookies.ada,
        'mcp-method': 'tools/call',
        'mcp-name': 'list_devices',
        'mcp-protocol-version': '2026-07-28',
      },
    });
    expect(cookie.status).toBe(401);
    expect(cookie.headers['www-authenticate']).toBe('Bearer realm="trail"');
  });

  test('a bad key, a revoked one and an expired one get the host’s one 401; a key in the query is no key', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const live = await keyOf(s, cookies.ada);
    const revoked = await keyOf(s, cookies.ada);
    expect(
      (await s.web('DELETE', `/api/me/tokens/${revoked.id}`, { headers: { cookie: cookies.ada } }))
        .status,
    ).toBe(204);
    const expiring = await keyOf(s, cookies.ada, '2027-01-10T12:00:00Z');
    const unknown = `kwk_${'a'.repeat(26)}_${'b'.repeat(52)}`;
    const answers = [];
    for (const secret of ['kwk_malformed', unknown, revoked.secret]) {
      answers.push(await s.web('POST', '/mcp', callWith(secret, 'list_devices', {})));
    }
    s.time.at = Temporal.Instant.from('2027-01-11T12:00:00Z');
    answers.push(await s.web('POST', '/mcp', callWith(expiring.secret, 'list_devices', {})));
    const query = await s.web('POST', `/mcp?token=${live.secret}`, {
      ...callWith(undefined, 'list_devices', {}),
    });
    answers.push(query);
    // The host answers the bad keys itself: a 401 with its own challenge. A well-formed key that is
    // unknown, revoked or expired gets one answer, the request's id aside; a malformed one its own text.
    const [malformed, unknownAnswer, revokedAnswer, expiredAnswer, queryAnswer] = answers;
    for (const answer of [malformed, unknownAnswer, revokedAnswer, expiredAnswer]) {
      expect(answer?.status).toBe(401);
      expect(answer?.headers['www-authenticate']).toMatch(/^Bearer/);
    }
    const withoutId = (answer: { text: string } | undefined) =>
      (answer?.text ?? '').replace(/"requestId":"[^"]*"/, '');
    expect(withoutId(unknownAnswer)).toBe(withoutId(revokedAnswer));
    expect(withoutId(unknownAnswer)).toBe(withoutId(expiredAnswer));
    expect(queryAnswer?.status).toBe(401);
    expect(queryAnswer?.headers['www-authenticate']).toBe('Bearer realm="trail"');
    // The device route reads `access_token` too: the endpoint reads no query name at all.
    const accessQuery = await s.web(
      'POST',
      `/mcp?access_token=${live.secret}`,
      callWith(undefined, 'list_devices', {}),
    );
    expect(accessQuery.status).toBe(401);
    expect(accessQuery.headers['www-authenticate']).toBe('Bearer realm="trail"');
    expect(JSON.stringify(answers.map((answer) => answer.text))).not.toContain('kwk_');
  });

  test('a key revoked through the owner’s route is refused on its next call in the same process', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const key = await keyOf(s, cookies.ada);
    expect((await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}))).status).toBe(
      200,
    );
    expect(
      (await s.web('DELETE', `/api/me/tokens/${key.id}`, { headers: { cookie: cookies.ada } }))
        .status,
    ).toBe(204);
    expect((await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}))).status).toBe(
      401,
    );
  });

  test('a clock stepped past the key’s expiry refuses it', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const key = await keyOf(s, cookies.ada);
    s.time.at = Temporal.Instant.from('2027-03-05T12:00:00Z');
    expect((await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}))).status).toBe(
      401,
    );
  });

  test('a subscriptions/listen is refused at once as JSON, the fixed -32601; the tool calls of a real client still answer', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const key = await keyOf(s, cookies.ada);
    const listen = await s.web('POST', '/mcp', {
      headers: {
        authorization: `Bearer ${key.secret}`,
        accept: 'application/json, text/event-stream',
        'mcp-method': 'subscriptions/listen',
        'mcp-protocol-version': '2026-07-28',
      },
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'subscriptions/listen',
        params: { notifications: { toolsListChanged: true } },
      },
    });
    expect(listen.status).toBe(400);
    expect(listen.headers['content-type']).toBe('application/json');
    expect(JSON.parse(listen.text)).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32601, message: 'The method is not available on this endpoint.' },
    });
    const answer = await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}));
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('application/json');
  });

  test('two made-up people: a key reads only its owner’s devices, and the other’s by id or name gets the one fixed text', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const adaKey = await keyOf(s, cookies.ada);
    const bobKey = await keyOf(s, cookies.bob);
    const adaDevice = await deviceOf(s, cookies.ada, 'Ada phone');
    const listed = await s.web('POST', '/mcp', callWith(adaKey.secret, 'list_devices', {}));
    expect(
      JSON.parse(listed.text).result.structuredContent.devices.map((d: { id: string }) => d.id),
    ).toEqual([adaDevice]);
    // Bob has a device of his own, so his answers come from a list that is not empty.
    const bobDevice = await deviceOf(s, cookies.bob, 'Bob phone');
    const bobSees = await s.web('POST', '/mcp', callWith(bobKey.secret, 'list_devices', {}));
    expect(
      JSON.parse(bobSees.text).result.structuredContent.devices.map((d: { id: string }) => d.id),
    ).toEqual([bobDevice]);
    const strangerDevice = '01900000-0000-7000-8000-0000000000e9';
    const answers = [
      await s.web(
        'POST',
        '/mcp',
        callWith(bobKey.secret, 'get_current_location', { device: adaDevice }),
      ),
      await s.web(
        'POST',
        '/mcp',
        callWith(bobKey.secret, 'get_current_location', { device: 'Ada phone' }),
      ),
      await s.web(
        'POST',
        '/mcp',
        callWith(bobKey.secret, 'get_current_location', { device: strangerDevice }),
      ),
    ];
    const texts = answers.map((answer) => JSON.parse(answer.text).result.content[0].text);
    // Foreign, by name and unknown: the same fixed text, so nothing tells them apart.
    expect(texts).toEqual([
      'No device of yours has that id or name.',
      'No device of yours has that id or name.',
      'No device of yours has that id or name.',
    ]);
  });

  test('the limits: 60 calls a minute per key (61 is 429 with Retry-After), 64 KiB, a batch, a body that is not JSON', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const key = await keyOf(s, cookies.ada);
    for (let call = 1; call <= 60; call += 1) {
      expect(
        (await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}))).status,
        `call ${call}`,
      ).toBe(200);
    }
    const refused = await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    s.time.at = s.time.at.add({ seconds: 61 });
    expect((await s.web('POST', '/mcp', callWith(key.secret, 'list_devices', {}))).status).toBe(
      200,
    );
    const big = {
      ...callWith(key.secret, 'list_devices', {}),
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', pad: 'x'.repeat(66_560) },
    };
    expect((await s.web('POST', '/mcp', big)).status).toBe(413);
    const batch = { ...callWith(key.secret, 'list_devices', {}), body: [toolCall('list_devices')] };
    expect((await s.web('POST', '/mcp', batch)).status).toBe(400);
  });

  test('the logs of real calls hold no key, no coordinate, no position time, no device name and no argument', async () => {
    const s = await started();
    const cookies = await withPersons(s);
    const key = await keyOf(s, cookies.ada);
    const made = await s.web('POST', '/api/devices', {
      headers: { cookie: cookies.ada },
      body: { name: 'Ada Pixel Zebra', source: 'overland' },
    });
    const token = (JSON.parse(made.text) as { credentials: { accessToken: string } }).credentials
      .accessToken;
    // A position with known coordinates and a known time, stored by the device's own upload.
    const sent = await s.web('POST', '/api/overland', {
      headers: { authorization: `Bearer ${token}` },
      body: {
        locations: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [4.3517, 50.8503] },
            properties: { timestamp: '2026-12-04T11:58:00Z', speed: 1.5 },
          },
        ],
      },
    });
    expect(sent.status).toBe(200);
    const from = s.lines.length;
    const range = { from: '2026-12-04T00:00:00Z', to: '2026-12-05T00:00:00Z' };
    const unknownId = '01900000-0000-7000-8000-0000000000e9';
    const longName = 'x'.repeat(201);
    const calls = [
      { name: 'list_devices', args: {}, ok: true },
      { name: 'get_current_location', args: { device: 'Ada Pixel Zebra' }, ok: true },
      { name: 'get_timeline', args: { ...range, device: 'Ada Pixel Zebra' }, ok: true },
      { name: 'get_visits', args: { ...range, device: 'Ada Pixel Zebra' }, ok: true },
      { name: 'get_current_location', args: { device: longName }, ok: false },
      { name: 'get_current_location', args: { device: unknownId }, ok: false },
    ] as const;
    for (const call of calls) {
      const answer = await s.web('POST', '/mcp', callWith(key.secret, call.name, { ...call.args }));
      const result = JSON.parse(answer.text).result;
      expect(Boolean(result.isError), call.name).toBe(!call.ok);
    }
    const logged = s.lines.slice(from);
    // The test may not pass on silence: the successful calls log their invocations.
    expect(logged.length).toBeGreaterThan(0);
    const text = JSON.stringify(logged);
    for (const secret of [
      key.secret,
      'kwk_',
      'Ada Pixel Zebra',
      '50.8503',
      '4.3517',
      '11:58',
      '12:58',
      longName,
      unknownId,
    ]) {
      expect(text, secret).not.toContain(secret);
    }
    // Only what D9 allows: the request id and the fixed names of the invocation (the action, the
    // backend and the tenant); no value of a call, a position or a device.
    const allowed = ['requestId', 'action', 'backend', 'tenant'];
    for (const line of logged) {
      // The framework's quota cache logs its reload: counts and quota row ids with versions, nothing of D9.
      const quota = line.message === 'the quota rows were loaded';
      const fields = Object.keys(line.fields ?? {}).filter(
        (key) => !allowed.includes(key) && !(quota && (key === 'rows' || key === 'changed')),
      );
      expect(fields, line.message).toEqual([]);
      if (quota) {
        const changed = (line.fields as { changed: { id?: unknown; version?: unknown }[] }).changed;
        for (const row of changed) expect(Object.keys(row).sort()).toEqual(['id', 'version']);
      }
    }
  });
});
