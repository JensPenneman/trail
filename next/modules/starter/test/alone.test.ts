import { defineApp } from '@keelwerk/core';
import { createLocalClient, startTestRuntime, testPrincipal } from '@keelwerk/testing';
import { expect, test } from 'vitest';
import { starter } from '../src/module.generated.ts';

test('starter composes into an app without problems and answers through a local client', async () => {
  const app = defineApp({ id: 'alone', modules: [starter] as const });
  expect(app.registry.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  const runtime = await startTestRuntime(app);
  try {
    const client = createLocalClient(runtime, { principal: testPrincipal(null) });
    const surface = await client.surface();
    expect(surface.modules.map((module) => module.id)).toContain('starter');
  } finally {
    await runtime.stop();
  }
});
