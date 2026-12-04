import { defineApp } from '@keelwerk/core';
import { startTestRuntime } from '@keelwerk/testing';
import { httpHost } from '@keelwerk/transport-http';
import { expect, test } from 'vitest';
import { createWeb } from '../src/web.ts';

test('web mounts on the host: the API answers unavailable without settings, and no other path is a route', async () => {
  const app = defineApp({ id: 'alone', modules: [createWeb({})] as const });
  expect(app.registry.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  const runtime = await startTestRuntime(app, { host: httpHost() });
  try {
    const headers = { 'x-tenant': runtime.tenants.acme.id };
    const send = (path: string, init: RequestInit = {}) =>
      runtime.fetch(new Request(`http://web.test${path}`, { ...init, headers }));
    expect((await send('/api/config')).status).toBe(503);
    for (const path of ['/other/v1/apply', '/other', '/_other']) {
      const answer = await send(path, { method: 'POST', body: '{}' });
      expect([answer.status, await answer.text()], path).toEqual([404, 'Not found.']);
    }
  } finally {
    await runtime.stop();
  }
});
