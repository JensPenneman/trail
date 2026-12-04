import type { TestProject } from "vitest/node";
import { migratedPool } from "../../compare/test/support/migrated-pool.ts";
import { removeLeftovers, type Server, startThrowaway } from "./support/throwaway.ts";

declare module "vitest" {
  export interface ProvidedContext {
    server: Server;
  }
}

/** Starts the run's one server with production's migrations applied; removes it at the end and on a signal. */
export default async function setup(project: TestProject): Promise<() => void> {
  removeLeftovers();
  const { stop, ...server } = await startThrowaway();
  const onSignal = () => {
    stop();
    process.exit(1);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    await (await migratedPool(server.url)).end();
    project.provide("server", server);
  } catch (error) {
    stop();
    throw error;
  }
  return () => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    stop();
  };
}
