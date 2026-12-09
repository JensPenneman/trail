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
// sign-up. Read-committed could let the two interleave and overwrite a subject, so the command
// opens serializable, as auth's revoke does, and a second concurrent write fails instead.
test('setAuthSubject is declared serializable, the isolation its race with linkSignUp needs', async () => {
  runtime = await startTestRuntime(app, { adapter: 'pglite', operators: true });
  expect(runtime.app.registry.actions.get('people.setAuthSubject')?.isolation).toBe('serializable');
});
