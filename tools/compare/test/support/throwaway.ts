import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { run } from "./run";

/** How a test reaches a throwaway server: the container, and its published port on 127.0.0.1. */
export interface Server {
  container: string;
  url: string;
}

const label = "compare-throwaway";
const compose = readFileSync(new URL("../../../../deploy/compose.yaml", import.meta.url), "utf8");
/** Production's own database image and initdb arguments (the db service of deploy/compose.yaml). */
const image = /^ {4}image: (postgres:\S+)$/m.exec(compose)?.[1] ?? "";
const initdbArgs = /POSTGRES_INITDB_ARGS: (.+)$/m.exec(compose)?.[1] ?? "";

export const docker = async (...args: string[]): Promise<string> => {
  const result = await run("docker", args);
  if (result.code !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr}`);
  return result.stdout.trim();
};

/** Removes what a killed run left behind. */
export async function removeLeftovers(): Promise<void> {
  const left = await docker("ps", "-aq", "--filter", `label=${label}`);
  if (left !== "") await docker("rm", "-f", ...left.split("\n"));
}

/** A stand-in for a service of the deployment (`app`, `worker`): it only runs, so `docker stop` and `docker start` can be carried out on it. */
export async function startStandIn(): Promise<{ container: string; stop: () => Promise<void> }> {
  const container = `compare-throwaway-${randomUUID().slice(0, 8)}`;
  const id = await docker(
    ...[
      "run",
      "-d",
      "--name",
      container,
      "--init",
      "--label",
      label,
      image,
      "tail",
      "-f",
      "/dev/null",
    ],
  );
  return { container, stop: async () => void (await docker("rm", "-f", id)) };
}

/** Starts a server of production's image, data in memory, on a random port; `stop` removes it. */
export async function startThrowaway(): Promise<Server & { stop: () => Promise<void> }> {
  if (image === "" || initdbArgs === "") throw new Error("the db service of compose.yaml changed");
  const password = randomBytes(8).toString("hex");
  const container = `compare-throwaway-${randomUUID().slice(0, 8)}`;
  const id = await docker(
    ...["run", "-d", "--name", container, "--label", label, "-p", "127.0.0.1::5432"],
    ...["--tmpfs", "/var/lib/postgresql", "-e", "POSTGRES_USER=trail", "-e", "POSTGRES_DB=trail"],
    ...["-e", `POSTGRES_PASSWORD=${password}`, "-e", `POSTGRES_INITDB_ARGS=${initdbArgs}`, image],
  );
  const stop = async () => void (await docker("rm", "-f", id));
  try {
    const port = (await docker("port", container, "5432/tcp")).split(":").pop();
    // the image's start-up serves a first server that listens on its socket only: wait for the real one
    while ((await run("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1"])).code !== 0) {
      if ((await docker("inspect", "-f", "{{.State.Running}}", container)) !== "true") {
        throw new Error(`the server stopped: ${await docker("logs", container)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return { container, url: `postgres://trail:${password}@127.0.0.1:${port}/trail`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
