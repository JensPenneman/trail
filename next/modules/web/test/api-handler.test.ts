import type { Clock, HttpContext, Invoker, Logger } from '@keelwerk/core';
import { apiErrorSchema } from '@trail/contracts/errors';
import { healthSchema } from '@trail/contracts/health';
import { expect, test } from 'vitest';
import { apiHandler } from '../src/executors/api-handler.ts';
import { readSettings } from '../src/read-settings.ts';
import { variables } from './support/start-api.ts';

const clock: Clock = { now: () => Temporal.Instant.from('2026-12-04T12:00:00Z') };
const lines: Record<string, unknown>[] = [];
const log: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: (message, fields) => {
    lines.push({ message, ...fields });
  },
  child: () => log,
};
/** The parts of a request's context the handler reads. */
const context = (path: string) =>
  ({
    path,
    requestId: 'request-1',
    carrier: { connection: { remote: { address: '192.0.2.1' } } },
  }) as unknown as HttpContext;
/** The routes these tests reach call no action. */
const invoker = {} as unknown as Invoker;
const handlerOf = (ready: () => Promise<boolean>) =>
  apiHandler({
    settings: readSettings(variables),
    clock,
    log,
    ready,
    perMinute: 600,
    // The routes this file reaches call no action.
    invoker: {} as never,
    surface: {} as never,
  });

test('the stores not answering is a 503 whose body says the database is down, and the liveness stays up', async () => {
  const handler = handlerOf(() => Promise.resolve(false));
  const answer = await handler(new Request('https://trail.test/api/health'), context('/health'));
  expect(answer.status).toBe(503);
  expect(healthSchema.parse(await answer.json())).toMatchObject({
    status: 'unavailable',
    db: 'down',
  });
  const live = await handler(
    new Request('https://trail.test/api/health/live'),
    context('/health/live'),
  );
  expect(live.status).toBe(200);
});

test('a failure nobody expected is a 500 internal that tells nothing, and the log line holds the error class and no message', async () => {
  const handler = handlerOf(() => Promise.reject(new TypeError('the secret of the request')));
  const answer = await handler(new Request('https://trail.test/api/health'), context('/health'));
  expect(answer.status).toBe(500);
  const body = await answer.text();
  expect(apiErrorSchema.parse(JSON.parse(body)).error.code).toBe('internal');
  expect(body).not.toContain('secret');
  expect(lines).toEqual([
    { message: 'The request failed.', requestId: 'request-1', error: 'TypeError' },
  ]);
});
