import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Exec, Run } from "../exec.ts";
import { names } from "../names.ts";
import { build, source } from "../prepare.ts";
import { limited } from "../step.ts";
import { removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

const signal = new AbortController().signal;
const tags = ["t24-next:0123456789ab", "t24-production:0123456789ab"];
const free = "Filesystem 1K-blocks Used Available Use% Mounted\noverlay 100 1 999999999 1% /\n";

/** A docker on which only `there` exists (every inspect of another thing says so), and the gate's disk read answers. */
const docker = (there: string[]) =>
  standIn((args) => {
    if (args[1] === "inspect") return { code: there.includes(args.at(-1) ?? "") ? 0 : 1 };
    return args[0] === "run" ? { stdout: free } : undefined;
  });

describe("the first step", () => {
  it.each([...names.containers, ...names.volumes, ...names.networks, ...tags])(
    "refuses to start when %s exists, before anything is made",
    async (name) => {
      const base = docker([name]);
      const { env } = testEnv(base.exec);
      await expect(build.run(env, signal)).rejects.toMatchObject({ message: "present" });
      expect(base.calls.every(({ args }) => args[1] === "inspect")).toBe(true);
    },
  );

  it("refuses a results folder that holds files, before any docker command", async () => {
    const base = docker([]);
    const { env } = testEnv(base.exec);
    writeFileSync(join(env.out, "b9-1-0-off.json"), "{}");
    await expect(build.run(env, signal)).rejects.toMatchObject({ message: "out_not_new" });
    expect(base.calls).toEqual([]);
  });

  it.each(["build", "compose"])("is ended at its limit when `docker %s` hangs", async (command) => {
    const base = docker([]);
    const hanging = Promise.withResolvers<AbortSignal | undefined>();
    const exec: Exec = {
      ...base.exec,
      run: (args, spec) =>
        args[0] === command
          ? new Promise<Run>((resolve) => {
              hanging.resolve(spec?.signal);
              spec?.signal?.addEventListener("abort", () =>
                resolve({ code: 143, stdout: "", stderr: "" }),
              );
            })
          : base.exec.run(args, spec),
    };
    const { env, pass } = testEnv(exec);
    const running = limited(env, build);
    expect(await hanging.promise).toBeDefined();
    pass(build.limitS * 1000);
    await expect(running).rejects.toMatchObject({ message: "limit", counts: { limitS: 3600 } });
  });
});

describe("the second step", () => {
  it("makes t24-proxy, the stand-in for the platform's network, an internal network", async () => {
    // the creation of the volumes fails, so the step ends right after the networks and volumes are made
    const base = standIn((args) => (args[0] === "volume" ? { code: 1 } : undefined));
    const { env } = testEnv(base.exec);
    await expect(source.run(env, signal)).rejects.toMatchObject({ message: "create" });
    const created = base.calls
      .map(({ args }) => args)
      .filter(([noun, verb]) => noun === "network" && verb === "create")
      .map((args) => ({ name: args.at(-1), internal: args.includes("--internal") }));
    expect(created).toEqual([
      { name: "t24-net", internal: false },
      { name: "t24-proxy", internal: true },
    ]);
  });
});
