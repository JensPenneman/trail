import { defineApp, type Logger } from '@keelwerk/core';
import { startTestRuntime } from '@keelwerk/testing';
import { httpHost } from '@keelwerk/transport-http';
import { createWeb } from '../../src/web.ts';

/** The public address of the made-up deployment of these tests. */
export const publicUrl = 'https://trail.test';
/** The time of the tests' clock: it stands still unless `at` is set. */
export const startOfTests = Temporal.Instant.from('2026-12-04T12:00:00Z');

/** An environment of the given variables. */
export const variablesOf = (...pairs: [name: string, value: string][]) => Object.fromEntries(pairs);

/** The settings of a deployment with nothing but its public address. */
export const variables = variablesOf(['PUBLIC_URL', publicUrl]);

/** The web module alone on a test runtime, its host serving through `fetch`; the clock is the test's own. */
export async function startApi(
  options: {
    variables?: Record<string, string | undefined>;
    perMinute?: number;
    logger?: Logger;
  } = {},
) {
  const now = { at: startOfTests };
  const app = defineApp({
    id: 'alone',
    modules: [createWeb(options.variables ?? variables, options.perMinute)] as const,
  });
  const runtime = await startTestRuntime(app, {
    host: httpHost(),
    clock: { now: () => now.at },
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
  const headers = { 'x-tenant': runtime.tenants.acme.id };
  /** One request, from `from` unless the caller names none (the harness gives each request its own address). */
  const send = (path: string, init: RequestInit = {}, from?: string): Promise<Response> =>
    runtime.fetch(
      new Request(`http://api.test${path}`, {
        ...init,
        headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
      }),
      from === undefined ? undefined : { remoteAddress: from },
    );
  return { runtime, now, send };
}
