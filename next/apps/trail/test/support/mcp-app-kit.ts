import { apiKeyWithSecretResponseSchema } from '@trail/contracts/apiKey';
import { expect } from 'vitest';
import type { Deployed } from './start-deployed.ts';
import { ada, goodPassword } from './start-deployed.ts';

/* The helpers of `/mcp` in the whole app (apps/trail/test/mcp-endpoint.test.ts): the made-up people, the calls, the keys. */

export const bob = {
  personId: '01900000-0000-7000-8000-000000000002',
  email: 'bob@example.test',
  displayName: 'Bob',
  timeZone: 'Asia/Tokyo',
};
export const expiry = '2027-03-04T12:00:00Z';
export const toolCall = (name: string, args: Record<string, unknown> = {}) => ({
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
export const callWith = (
  secret: string | undefined,
  name: string,
  args?: Record<string, unknown>,
) => ({
  headers: {
    ...(secret === undefined ? {} : { authorization: `Bearer ${secret}` }),
    accept: 'application/json, text/event-stream',
    'mcp-method': 'tools/call',
    'mcp-name': name,
    'mcp-protocol-version': '2026-07-28',
  },
  body: toolCall(name, args),
});

export async function withPersons(s: Deployed) {
  /** The session cookie of a person who signed in with the password. */
  const cookieOf = (answer: { cookies: readonly string[] }) =>
    answer.cookies[0]?.split(';')[0] ?? '';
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
export async function keyOf(s: Deployed, cookie: string, expiresAt = expiry) {
  const made = await s.web('POST', '/api/me/tokens', {
    headers: { cookie },
    body: { name: 'assistant', scopes: ['read'], expiresAt },
  });
  expect(made.status).toBe(201);
  const parsed = apiKeyWithSecretResponseSchema.parse(JSON.parse(made.text));
  return { id: parsed.token.id, secret: parsed.secret };
}

/** A device of a person, made through the dashboard's route. */
export async function deviceOf(s: Deployed, cookie: string, name: string) {
  const made = await s.web('POST', '/api/devices', {
    headers: { cookie },
    body: { name, source: 'overland' },
  });
  return (JSON.parse(made.text) as { device: { id: string } }).device.id;
}
