import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { createLocalClient, startTestRuntime, testPrincipal } from '@keelwerk/testing';
import { people } from '@trail-next/module-people';
import { expect, test } from 'vitest';
import { devices } from '../src/module.generated.ts';

test('devices composes into an app without problems and answers through a local client', async () => {
  const app = defineApp({ id: 'alone', modules: [auth, devices, people] as const });
  expect(app.registry.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  const runtime = await startTestRuntime(app);
  try {
    const client = createLocalClient(runtime, { principal: testPrincipal(null) });
    const surface = await client.surface();
    expect(surface.modules.map((module) => module.id)).toContain('devices');
  } finally {
    await runtime.stop();
  }
});
