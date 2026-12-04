import { afterAll, describe, expect, it } from "vitest";
import { names, owner } from "../names.ts";
import { productionDb } from "../stack.ts";
import { openNames, removeAll } from "../step.ts";
import { removeOut, standIn, testEnv } from "./support/standin.ts";

const repo = new URL("../../..", import.meta.url).pathname;

afterAll(removeOut);

describe("the names guard", () => {
  const stranger = [
    ["containers", "trail-app"],
    ["containers", "zeus-db"],
    ["containers", "launchway-agent"],
    ["containers", "t24-rehearsal-app-2"],
    ["volumes", "trail-pgdata"],
    ["networks", "bridge"],
  ] as const;

  it.each(stranger)("refuses the %s %s before any docker command", async (kind, name) => {
    const { calls, exec } = standIn();
    const { docker } = testEnv(exec).env;
    expect(() => docker.remove(kind, name)).toThrow("is not on the list");
    expect(() => docker.inspect(kind, name)).toThrow("is not on the list");
    expect(calls).toHaveLength(0);
  });

  it("refuses an image that is neither the rehearsal's own nor an external one", () => {
    const { calls, exec } = standIn();
    const { docker } = testEnv(exec).env;
    for (const tag of ["postgres:latest", "t24-next:latest", "trail:abc1234"])
      expect(() => docker.removeImage(tag)).toThrow("is not on the list");
    expect(calls).toHaveLength(0);
  });

  it("refuses a container, a volume or a network of a run on any other name", () => {
    const { calls, exec } = standIn();
    const { docker } = testEnv(exec).env;
    const base = { image: productionDb(repo).image };
    expect(() => docker.run({ ...base, name: "trail-db" })).toThrow();
    expect(() =>
      docker.run({ ...base, name: "t24-probe", volumes: [["trail-data", "/data"]] }),
    ).toThrow();
    expect(() => docker.run({ ...base, name: "t24-probe", network: "host" })).toThrow();
    expect(() => docker.createVolume("data")).toThrow();
    expect(() => docker.connect("bridge", "t24-probe", "alias")).toThrow();
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["-v", "trail-data:/data"],
    ["--volume=trail-data:/data"],
    ["--volumes-from=trail-db"],
    ["--mount", "type=bind,src=/,dst=/host"],
    ["--network=host"],
    ["--net", "host"],
  ])("refuses a flag that names a volume, a network or a mount (%s)", (...flags) => {
    const { calls, exec } = standIn();
    const { docker } = testEnv(exec).env;
    const base = { image: productionDb(repo).image, name: "t24-probe" };
    expect(() => docker.run({ ...base, flags })).toThrow("a flag names a thing");
    expect(calls).toHaveLength(0);
  });

  it("has no way round the guard: no raw exec", () => {
    expect(testEnv(standIn().exec).env.docker).not.toHaveProperty("exec");
  });

  it("gives everything it makes the owner label of its part", async () => {
    const { calls, exec } = standIn();
    const { docker } = testEnv(exec).env;
    await docker.createVolume("t24-export");
    await docker.createNetwork("t24-net", true);
    await docker.run({ name: "t24-probe", image: productionDb(repo).image, detach: true });
    for (const { args } of calls) expect(args).toContain(`${owner}=a`);
  });
});

describe("the teardown", () => {
  it("removes by exact name what carries its part's label, and nothing else", async () => {
    const labels = new Map<string, string>([
      ["t24-source", "a"],
      ["t24-production", "b"],
      ["t24-net", "a"],
      ["t24-proxy", ""],
      ["t24-export", "a"],
    ]);
    const { calls, exec } = standIn((args) => {
      const name = args.at(-1) ?? "";
      if (args.includes("-f") && args[0] !== "rm" && args[0] !== "build")
        return labels.has(name) ? { stdout: `${labels.get(name)}\n` } : { code: 1 };
      if (args[0] === "rm") return void labels.delete(name);
      if (args[0] === "network" || args[0] === "volume")
        return args[1] === "rm" ? void labels.delete(name) : labels.has(name) ? {} : { code: 1 };
      return labels.has(name) ? {} : { code: 1 };
    });
    const { env } = testEnv(exec);
    const open = openNames();
    await removeAll(env, open);
    expect(open.size).toBe(0);
    const removed = calls
      .map(({ args }) => args)
      .filter((args) => args[0] === "rm" || args[1] === "rm");
    expect(removed.map((args) => args.at(-1)).sort()).toEqual([
      "t24-export",
      "t24-net",
      "t24-source",
    ]);
    expect([...labels.keys()].sort()).toEqual(["t24-production", "t24-proxy"]);
    for (const { args } of calls)
      for (const arg of args.filter((a) => a.startsWith("t24")))
        expect([...names.containers, ...names.volumes, ...names.networks]).toContain(arg);
  });
});
