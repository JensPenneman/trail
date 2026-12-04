import { defineApp } from '@keelwerk/core';
import { startTestRuntime } from '@keelwerk/testing';
import { httpHost } from '@keelwerk/transport-http';
import { expect, test } from 'vitest';
import { createWeb } from '../src/web.ts';

/** The web module alone on a host: the answer of a path with the given settings. */
async function answersOf(variables: Record<string, string>, paths: string[], method = 'GET') {
  const app = defineApp({ id: 'alone', modules: [createWeb(variables)] as const });
  expect(app.registry.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  const runtime = await startTestRuntime(app, { host: httpHost() });
  try {
    const headers = { 'x-tenant': runtime.tenants.acme.id };
    return await Promise.all(
      paths.map(async (path) => {
        const answer = await runtime.fetch(
          new Request(`http://web.test${path}`, {
            method,
            headers,
            ...(method === 'POST' ? { body: '{}' } : {}),
          }),
        );
        return [path, answer.status, await answer.text()] as const;
      }),
    );
  } finally {
    await runtime.stop();
  }
}

test('without settings the API and the pages answer unavailable', async () => {
  const answers = await answersOf({}, ['/api/config', '/', '/sign-in.html', '/other']);
  expect(answers.map(([, status]) => status)).toEqual([503, 503, 503, 503]);
});

test('with them, no other path is a route: a text 404', async () => {
  const answers = await answersOf(
    Object.fromEntries([['PUBLIC_URL', 'https://trail.test']]),
    ['/other/v1/apply', '/other', '/_other'],
    'POST',
  );
  expect(answers.map(([, status, text]) => [status, text])).toEqual([
    [404, 'Not found.'],
    [404, 'Not found.'],
    [404, 'Not found.'],
  ]);
});
