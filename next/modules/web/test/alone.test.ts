import { defineApp } from '@keelwerk/core';
import { startTestRuntime } from '@keelwerk/testing';
import { httpHost } from '@keelwerk/transport-http';
import { expect, test } from 'vitest';
import { createWeb } from '../src/web.ts';

test('web mounts the mirror route on the host and answers a message that is no message as malformed', async () => {
  const app = defineApp({ id: 'alone', modules: [createWeb({})] as const });
  expect(app.registry.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  const runtime = await startTestRuntime(app, { host: httpHost() });
  try {
    const headers = { 'x-tenant': runtime.tenants.acme.id };
    const post = (path: string, body: string) =>
      runtime.fetch(new Request(`http://web.test${path}`, { method: 'POST', headers, body }));
    const malformed = await post('/_mirror/v1/apply', '{}');
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: 'malformed' });
    expect((await post('/_mirror/v1/other', '{}')).status).toBe(404);
  } finally {
    await runtime.stop();
  }
});
