import { afterAll, expect, it } from "vitest";
import type { Run } from "../exec.ts";
import { end, main } from "../part.ts";
import { Fail, openNames, type Step } from "../step.ts";
import { removeOut, standIn, testEnv, turn } from "./support/standin.ts";

afterAll(removeOut);

it("ends a `docker logs` that hangs on the failed part's path at the teardown's limit", async () => {
  const base = standIn();
  const entered = Promise.withResolvers<AbortSignal | undefined>();
  const release = Promise.withResolvers<Run>();
  const exec: typeof base.exec = {
    ...base.exec,
    // the first container's logs never return
    run: async (args, spec) => {
      if (args[0] !== "logs") return base.exec.run(args, spec);
      entered.resolve(spec?.signal);
      return release.promise;
    },
  };
  const { env, printed, pass } = testEnv(exec);
  const failing: Step = {
    name: "one",
    locked: false,
    limitS: 60,
    run: async () => {
      throw new Fail("export");
    },
  };
  const running = main([failing], ["run", "one"], env);
  const signal = await entered.promise;
  expect(signal?.aborted).toBe(false);
  pass(end.limitS * 1000);
  await turn();
  expect(signal?.aborted).toBe(true);
  expect(printed[1]).toBe(
    `teardown: limit, ${openNames().size} left: ${[...openNames()].join(" ")}`,
  );
  release.resolve({ code: 0, stdout: "", stderr: "" });
  expect(await running).toBe(1);
});
