import { readFileSync } from 'node:fs';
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

const hostOptions = (variables: Record<string, string>) =>
  (
    deploymentOf(variables).infrastructure as readonly {
      kind?: string;
      options?: { trustedProxies?: readonly string[] };
    }[]
  ).find((entry) => entry.kind === 'httpHost')?.options;

test('the host trusts no proxy unless TRAIL_TRUSTED_PROXIES names its network, and then exactly those ranges', () => {
  expect(hostOptions({})?.trustedProxies).toEqual([]);
  expect(
    hostOptions(Object.fromEntries([['TRAIL_TRUSTED_PROXIES', ' 172.18.0.0/16 , fd00::/8 ,']]))
      ?.trustedProxies,
  ).toEqual(['172.18.0.0/16', 'fd00::/8']);
});

test('the host bounds the event streams: ten for one person, 5,000 in all', () => {
  const options = deploymentOf({}).infrastructure as readonly {
    kind?: string;
    options?: { live?: unknown };
  }[];
  expect(options.find((entry) => entry.kind === 'httpHost')?.options?.live).toEqual({
    maxStreamsPerPrincipal: 10,
    maxStreams: 5000,
  });
});

test('a request may take as long as a 5 MiB batch of the phone needs on a 0.25 Mbit/s uplink', () => {
  const options = (
    deploymentOf({}).infrastructure as readonly {
      kind?: string;
      options?: { maxBodyBytes?: number; requestTimeoutMs?: number };
    }[]
  ).find((entry) => entry.kind === 'httpHost')?.options;
  expect(options?.maxBodyBytes).toBe(5 * 1024 * 1024);
  // The batch needs 167,772 ms on that uplink: the bound is pinned, with its margin, at 180 s.
  expect(options?.requestTimeoutMs).toBe(180_000);
});

test('a host or a range that trusts everything is refused as a trusted proxy: the edge is named by its network', () => {
  const hosts = ['172.18.0.2', '172.18.0.2/32', '::1', '::1/128', '::ffff:172.18.0.2/128'];
  const everything = [
    '172.18.0.0/',
    '::/',
    '0.0.0.0/0',
    '::/0',
    '172.18.0.0/+16',
    '172.18.0.0/1e1',
  ];
  for (const host of [...hosts, ...everything]) {
    expect(() => deploymentOf(Object.fromEntries([['TRAIL_TRUSTED_PROXIES', host]])), host).toThrow(
      /is not a network/,
    );
  }
  expect(
    hostOptions(Object.fromEntries([['TRAIL_TRUSTED_PROXIES', '172.18.0.0/31,fd00::/127']]))
      ?.trustedProxies,
  ).toEqual(['172.18.0.0/31', 'fd00::/127']);
});

test("the deploy description holds the app's memory cap of 1,536 MiB and the database's limit of 200 connections", () => {
  const compose = readFileSync(
    new URL('../../../.launchway/compose.yaml', import.meta.url),
    'utf8',
  );
  const lines = compose.split('\n').map((line) => line.trim());
  expect(lines.filter((line) => line === 'mem_limit: 1536m')).toHaveLength(1);
  expect(lines.filter((line) => line === 'memswap_limit: 1536m')).toHaveLength(1);
  expect(
    lines.filter((line) => line === 'command: ["postgres", "-c", "max_connections=200"]'),
  ).toHaveLength(1);
});
