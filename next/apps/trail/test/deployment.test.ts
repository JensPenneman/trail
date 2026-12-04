import type { DeploymentDefinition, EventWorker } from '@keelwerk/core';
import { expect, test, vi } from 'vitest';

const file = new URL('../../../.launchway/deployment.ts', import.meta.url);
const { deploymentOf } = (await import(file.href)) as {
  deploymentOf: (variables: Record<string, string>) => DeploymentDefinition;
};
const parts = deploymentOf({}).infrastructure as readonly { id?: string }[];
const part = (id: string) => parts.find((one) => one.id === id);

test("the deployment's erasure worker polls the ledger every 60 seconds", async () => {
  const worker = part('events.erasure') as EventWorker | undefined;
  expect(worker).toBeDefined();
  // Started on a context that holds nothing but a log: its start pass fails and is logged, and the poll is
  // then scheduled, which is the one timer the worker sets. The delay is read, no clock is waited on.
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const stop = new AbortController();
  const log = { error: vi.fn() };
  await worker?.start({ signal: stop.signal, log } as never);
  expect(timers.mock.calls.map((call) => call[1])).toEqual([60_000]);
  expect(log.error).toHaveBeenCalledTimes(1);
  await worker?.stop(Temporal.Now.instant());
  timers.mockRestore();
});

test('the deployment holds retention with its defaults', () => {
  expect(part('events.retention')).toBeDefined();
});
