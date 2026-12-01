import type { TestProject } from 'vitest/node';
import { runRoles } from './roles.ts';
import { type PostgresServer, startServer, stopServer } from './server.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: PostgresServer;
    /** The guard for hooks in milliseconds: the one limit of the lane, which also ends a wait for a server. */
    guard: number;
  }
}

let containerId: string | undefined;

/**
 * Starts the server of the run for the tests that need two units open at once, and makes the
 * shadow's own roles on it with its compose file's `roles` service: an owner that owns the database
 * and applies the schema, and an application role that is neither superuser nor allowed to bypass
 * row-level security (keelwerk refuses any other). `teardown` stops it by its id at the end.
 */
export async function setup(project: TestProject) {
  const server = await startServer(project.config.hookTimeout);
  containerId = server.containerId;
  try {
    const roles = await runRoles(server.containerId, server.passwords);
    if (roles.code !== 0) throw new Error(`The roles service failed: ${roles.output}`);
    project.provide('postgres', server);
    project.provide('guard', project.config.hookTimeout);
  } catch (error) {
    await teardown();
    throw error;
  }
}

/** Stops the server this run started. */
export async function teardown() {
  if (containerId !== undefined) await stopServer(containerId);
  containerId = undefined;
}
