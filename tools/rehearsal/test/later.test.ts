import { afterAll, describe, expect, it } from "vitest";
import { erase, keep, later } from "../b-later.ts";
import { Fail } from "../step.ts";
import { end, says, shadowAnswer } from "./support/shadow.ts";
import { removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

const signal = new AbortController().signal;
const say = says({ end, mirror: "1|0|0|0" });

/** B8's environment: the app runs `running`; the later checkout holds one more migration than the shadow's. */
function laterEnv(running: string, compose = 0) {
  const answer = shadowAnswer(say);
  const base = standIn((args, spec) => {
    if (args.join(" ").includes("Config.Image")) return { stdout: `${running}\n` };
    if (args[0] === "compose") return { code: compose };
    return answer(args, spec);
  });
  const { env } = testEnv(base.exec, {
    later: "/later",
    http: async () => ({ status: 204, body: "" }),
    migrations: (tree) => (tree === "/later" ? 4 : 3),
  });
  return { env, calls: base.calls };
}

describe("B8, the later commit", () => {
  it.each(["t24-next:aaaaaaaaaaaa", "t24-next:0123456789ab-m", "trail:0123456789ab"])(
    "refuses to count the migrations when the app runs %s, not the checkout named",
    async (running) => {
      const { env, calls } = laterEnv(running);
      await expect(later.run(env, signal)).rejects.toMatchObject({ message: "not_deployed" });
      expect(calls.some(({ args }) => args[0] === "compose")).toBe(false);
    },
  );

  it("goes on to deploy the later commit's image when the app runs the checkout named", async () => {
    const { env, calls } = laterEnv("t24-next:0123456789ab", 1);
    await expect(later.run(env, signal)).rejects.toMatchObject({ message: "compose" });
    const compose = calls.filter(({ args }) => args[0] === "compose");
    expect(compose[0]?.spec?.env?.["T24_TAG"]).toBe("0123456789ab-m");
  });
});

describe("C1, the kept stack", () => {
  it("is started again as it was kept, neither built nor deployed anew", async () => {
    const { env, calls } = laterEnv("t24-next:0123456789ab-m");
    await erase.run(env, signal);
    const compose = calls.filter(({ args }) => args[0] === "compose");
    expect(compose).toHaveLength(1);
    const [{ args, spec }] = compose as [(typeof compose)[number]];
    expect(args).toEqual(expect.arrayContaining(["up", "--no-build", "never"]));
    expect(args).not.toContain("build");
    expect(args).not.toContain("pull");
    expect(args).toContain("/later/next/.launchway/compose.yaml");
    expect(spec?.env?.["T24_TAG"]).toBe("0123456789ab-m");
  });

  it("needs the later checkout, as B8 did", async () => {
    const { env } = testEnv(standIn().exec);
    await expect(erase.run(env, signal)).rejects.toBeInstanceOf(Fail);
  });
});

describe("B10, the stack kept", () => {
  it("fails when the stop did", async () => {
    const { env } = testEnv(standIn(() => ({ code: 1 })).exec);
    await expect(keep.run(env, signal)).rejects.toMatchObject({
      message: "stop",
      counts: { code: 1 },
    });
  });
});
