import { afterAll, describe, expect, it } from "vitest";
import { realExec } from "../exec.ts";
import { names, ownImage, project } from "../names.ts";
import { composeEnv, composeFiles } from "../stack.ts";
import { removeOut, testEnv } from "./support/standin.ts";

afterAll(removeOut);

interface Config {
  services: Record<string, { image: string; labels: Record<string, string> }>;
  volumes: Record<string, { name: string; external?: boolean }>;
  networks: Record<string, { name: string }>;
}

/** What compose makes of the shadow's file and the rehearsal's override, with the made-up variables the script gives it. */
const config = async (): Promise<{ resolved: Config; text: string }> => {
  const { env } = testEnv(realExec);
  const run = await env.docker.compose(composeFiles(env), ["config", "--format", "json"], {
    env: composeEnv(env),
  });
  expect(run.code, run.stderr).toBe(0);
  return { resolved: JSON.parse(run.stdout) as Config, text: run.stdout };
};

describe("what compose makes of the two files", () => {
  it("is the rehearsal's own project, and only things of the list", async () => {
    const { resolved } = await config();
    const services = Object.keys(resolved.services);
    expect(services.toSorted()).toEqual(["app", "db", "migrate", "roles", "setup"]);
    for (const service of services) expect(names.containers).toContain(`${project}-${service}-1`);
    for (const volume of Object.values(resolved.volumes))
      expect(names.volumes).toContain(volume.name);
    for (const network of Object.values(resolved.networks))
      expect(names.networks).toContain(network.name);
  });

  it("mounts the rehearsal's own database volume, never the shadow's, whatever the key", async () => {
    const { resolved, text } = await config();
    expect(resolved.volumes["db"]).toEqual({ name: "t24-shadow-db", external: true });
    expect(text).not.toContain("trail-next-db");
  });

  it("runs the rehearsal's images, and labels everything with the part", async () => {
    const { resolved } = await config();
    for (const service of ["app", "migrate", "setup"])
      expect(resolved.services[service]?.image).toMatch(ownImage);
    for (const { labels } of Object.values(resolved.services))
      expect(labels).toEqual({ "t24-rehearsal-owner": "a" });
  });
});
