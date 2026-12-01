import type { TestProject } from "vitest/node";
import { migratedPool } from "./support/migrated-pool";
import { publicRightsQuery } from "./support/public-rights";
import { removeLeftovers, type Server, startThrowaway } from "./support/throwaway";

declare module "vitest" {
  export interface ProvidedContext {
    server: Server;
    /** What PUBLIC may do on the fresh server, before any test has created or dropped a role. */
    publicRights: string;
  }
}

/** Starts the run's one server with production's migrations applied; removes it at the end. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  await removeLeftovers();
  const { stop, ...server } = await startThrowaway();
  try {
    const pool = await migratedPool(server.url);
    const rights = await pool.query<{ rights: string }>(publicRightsQuery);
    await pool.end();
    project.provide("publicRights", rights.rows.map((row) => row.rights).join("\n"));
    project.provide("server", server);
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}
