import { afterAll, describe, expect, it } from "vitest";
import { realExec } from "../exec.ts";
import { names, ownImage, project } from "../names.ts";
import { composeEnv, composeFiles } from "../stack.ts";
import { removeOut, testEnv } from "./support/standin.ts";

afterAll(removeOut);

interface Config {
  services: Record<
    string,
    {
      image: string;
      labels: Record<string, string>;
      container_name?: string;
      volumes?: { source: string }[];
      volumes_from?: string[];
      external_links?: string[];
    }
  >;
  volumes: Record<string, { name: string; external?: boolean }>;
  networks: Record<string, { name: string; external?: boolean }>;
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

  it("mounts and joins only the rehearsal's own volumes and networks, whatever the key", async () => {
    const { resolved } = await config();
    // compose calls external what the script makes before the stack starts (t24-shadow-db, t24-proxy)
    const named = (things: Record<string, { name: string; external?: boolean }>) =>
      Object.fromEntries(
        Object.entries(things).map(([key, { name, external }]) => [
          key,
          { name, external: external === true },
        ]),
      );
    expect(named(resolved.volumes)).toEqual({
      db: { name: "t24-shadow-db", external: true },
      ledger: { name: `${project}_ledger`, external: false },
    });
    expect(named(resolved.networks)).toEqual({
      backend: { name: `${project}_backend`, external: false },
      proxy: { name: "t24-proxy", external: true },
    });
    for (const { volumes = [] } of Object.values(resolved.services))
      for (const { source } of volumes) expect(resolved.volumes).toHaveProperty(source);
  });

  it("takes nothing from another container, and names none", async () => {
    const { resolved, text } = await config();
    for (const { container_name, volumes_from, external_links } of Object.values(
      resolved.services,
    )) {
      expect(container_name).toBeUndefined();
      expect(volumes_from).toBeUndefined();
      expect(external_links).toBeUndefined();
    }
    // volumes_from, ipc, pid and network_mode all name another container as "container:<name>"
    expect(text).not.toContain('"container:');
    // a real deployment's container names all start with launchway-
    // the alias trail-next-db and the host in the database urls are allowed: they name no volume or container
    expect(text).not.toContain("launchway-");
  });

  it("runs the rehearsal's images, and labels everything with the part", async () => {
    const { resolved } = await config();
    for (const service of ["app", "migrate", "setup"])
      expect(resolved.services[service]?.image).toMatch(ownImage);
    for (const { labels } of Object.values(resolved.services))
      expect(labels).toEqual({ "t24-rehearsal-owner": "a" });
  });
});
