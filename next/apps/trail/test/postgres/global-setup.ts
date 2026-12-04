import process, { pid } from 'node:process';
import type { TestProject } from 'vitest/node';
import { tenantDomain } from '../support/tenant-domain.ts';
import { limitDatabase } from './budget.ts';
import { type Chain, startChain } from './chain.ts';
import { removeLeftBehind, removeOwned } from './lane.ts';
import { runRoles } from './roles.ts';
import { type PostgresServer, startServer } from './server.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: PostgresServer;
    /** How many test files run at once on the server: the number its connection limit is computed for (budget.ts). */
    workers: number;
    /** The guard for hooks in milliseconds: the one limit of the lane, which also ends a wait for a server. */
    guard: number;
    /** The id of the process that owns what the lane makes (it labels every container, volume, network and image). */
    owner: number;
    /** The whole compose chain of the shadow, started once for the lane and read by the test of it. */
    chain: Chain;
  }
}

/** The signals that end a run: what it made is removed before the process ends by them. */
const endings = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const removeAtSignal = (signal: NodeJS.Signals) => {
  removeOwned(pid);
  process.kill(pid, signal);
};

/**
 * Starts what the lane's tests read: first the removal of what an earlier run left behind whose
 * owning process no longer exists; then the server of the run for the tests that need two units
 * open at once, with the shadow's own roles made on it by its compose file's `roles` service (an
 * owner that owns the database and applies the schema, and an application role that is neither
 * superuser nor allowed to bypass row-level security: keelwerk refuses any other); then the
 * whole chain of the compose file, built and started. `teardown` removes all of it at the end, and so
 * does a signal that ends the run.
 */
export async function setup(project: TestProject) {
  removeLeftBehind();
  for (const signal of endings) process.once(signal, removeAtSignal);
  try {
    const server = await startServer(pid, project.config.hookTimeout, project.config.maxWorkers);
    const roles = await runRoles(server);
    if (roles.code !== 0) throw new Error(`The roles service failed: ${roles.output}`);
    await limitDatabase(server.containerId, 'trail_next');
    project.provide('postgres', server);
    project.provide('guard', project.config.hookTimeout);
    project.provide('workers', project.config.maxWorkers);
    project.provide('owner', pid);
    project.provide('chain', await startChain(pid, tenantDomain));
  } catch (error) {
    teardown();
    throw error;
  }
}

/** Removes everything this run made: its server, its chain with its volumes, network and image. */
export function teardown() {
  removeOwned(pid);
}
