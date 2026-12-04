import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { createLocalClient, startTestRuntime, testPrincipal } from '@keelwerk/testing';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { expect, test } from 'vitest';
import { processing } from '../src/module.generated.ts';

test('processing composes into an app without problems and answers through a local client', async () => {
  const app = defineApp({
    id: 'alone',
    modules: [processing, auth, people, devices, tracks] as const,
  });
  expect(app.registry.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  const runtime = await startTestRuntime(app, {
    config: { tracks: { mirrorKey: Buffer.alloc(32, 1).toString('base64'), mirrorKeyId: 'k' } },
  });
  try {
    const client = createLocalClient(runtime, { principal: testPrincipal(null) });
    const surface = await client.surface();
    expect(surface.modules.map((module) => module.id)).toContain('processing');
  } finally {
    await runtime.stop();
  }
});
