import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { startTestRuntime } from '@keelwerk/testing';
import { afterEach, expect, test } from 'vitest';
import { people } from '../src/module.generated.ts';

const app = defineApp({ id: 'people-subject-isolation', modules: [auth, people] as const });

let runtime: Awaited<ReturnType<typeof startTestRuntime<typeof app>>> | undefined;
afterEach(async () => {
  await runtime?.stop();
  runtime = undefined;
});

// setAuthSubject reads a person and then writes the same row, as linkSignUp does inline for a
// sign-up. What keeps a subject from being overwritten or held twice is the unique index on the
// subject and the row's version check, not the isolation level: when a write loses, the framework
// retries it, and the caller then sees the conflict error or an unavailable error.
test("setAuthSubject is declared serializable, as auth's revoke is", async () => {
  runtime = await startTestRuntime(app, { adapter: 'pglite', operators: true });
  expect(runtime.app.registry.actions.get('people.setAuthSubject')?.isolation).toBe('serializable');
});
