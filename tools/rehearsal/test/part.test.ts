import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { countsOf } from "../counts.ts";
import { execOf, type Run } from "../exec.ts";
import { end, main } from "../part.ts";
import { steps as partB } from "../part-b.ts";
import { Fail, openNames, type Step } from "../step.ts";
import { counts, removeOut, standIn, testEnv, turn } from "./support/standin.ts";

afterAll(removeOut);

const step = (run: Step["run"]): Step => ({ name: "one", locked: false, limitS: 60, run });

describe("a part's command line", () => {
  it("lists the steps with their lock and limit", async () => {
    const { env, printed } = testEnv(standIn().exec);
    expect(await main([step(async () => ({}))], ["list"], env)).toBe(0);
    expect(printed).toEqual(["one unlocked 60"]);
  });

  it("writes the result file of a step that is done", async () => {
    const { env, printed } = testEnv(standIn().exec);
    expect(await main([step(async () => ({ rows: 3 }))], ["run", "one"], env)).toBe(0);
    expect(JSON.parse(readFileSync(join(env.out, "one.json"), "utf8"))).toMatchObject({ rows: 3 });
    expect(printed[0]).toMatch(/^one: done in \d+ s/);
  });

  it("keeps the logs, tears down and exits 1 when a step fails", async () => {
    const base = standIn((args) => (args[0] === "logs" ? { stdout: "a log line" } : { code: 1 }));
    const { env, printed } = testEnv(base.exec);
    const failing = step(async () => {
      throw new Fail("export", { code: 3 });
    });
    expect(await main([failing], ["run", "one"], env)).toBe(1);
    expect(printed[0]).toBe('one: failed (export) {"code":3}');
    expect(printed[1]).toBe("teardown: 0 left");
    expect(existsSync(join(env.out, "logs", "t24-source.log"))).toBe(true);
    expect(base.calls.some(({ args }) => args.includes("down"))).toBe(true);
  });

  it("fails by the same way when a child process's output cannot be made into text", async () => {
    const base = standIn();
    const { env, printed } = testEnv(base.exec);
    const failing = vi.spyOn(Buffer, "concat").mockImplementation(() => {
      throw new Error("not a text");
    });
    const running = main(
      [step(async () => ({ code: (await execOf(process.execPath).run(["-e", "0"])).code }))],
      ["run", "one"],
      env,
    );
    // the teardown's commands are the stand-in's, which make no text of their own
    const code = await running.finally(() => failing.mockRestore());
    expect(code).toBe(1);
    expect(printed).toEqual(["one: failed (error) {}", "teardown: 0 left"]);
    expect(base.calls.some(({ args }) => args.includes("down"))).toBe(true);
  });

  it("ends the failed part's teardown at the teardown's limit, and names what stays", async () => {
    const base = standIn();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<Run>();
    const exec: typeof base.exec = {
      ...base.exec,
      // the stack's `compose down` never returns
      run: async (args, spec) => {
        if (!args.includes("down")) return base.exec.run(args, spec);
        entered.resolve();
        return release.promise;
      },
    };
    const { env, printed, pass } = testEnv(exec);
    const failing = step(async () => {
      throw new Fail("export");
    });
    const running = main([failing], ["run", "one"], env);
    await entered.promise;
    pass(end.limitS * 1000);
    await turn();
    release.resolve({ code: 0, stdout: "", stderr: "" });
    expect(await running).toBe(1);
    expect(printed[1]).toBe(
      `teardown: limit, ${openNames().size} left: ${[...openNames()].join(" ")}`,
    );
  });

  it("names what could not be removed after a failed step", async () => {
    const stuck = standIn((args) =>
      args[1] === "inspect" && args[0] !== "image" && args.includes("-f")
        ? { stdout: "a\n" }
        : undefined,
    );
    const { env, printed } = testEnv(stuck.exec);
    const failing = step(async () => {
      throw new Fail("export");
    });
    expect(await main([failing], ["run", "one"], env)).toBe(1);
    expect(printed[1]).toBe(`teardown: ${openNames().size} left: ${[...openNames()].join(" ")}`);
  });

  it("refuses an unknown step", async () => {
    const { env, printed } = testEnv(standIn().exec);
    expect(await main([step(async () => ({}))], ["run", "other"], env)).toBe(2);
    expect(printed).toEqual(["usage: list | run <step>"]);
  });
});

describe("part B", () => {
  const stopped = [
    "b7",
    "later",
    "b9-prepare",
    "b9-1-0",
    "b9-2-5",
    "b9-1-extra",
    "b9-judge",
    "stop",
    "erase",
  ];

  it("has the step b7 right after the range deletion, and the later steps after it", () => {
    const names = partB.map((step) => step.name);
    expect(names.slice(names.indexOf("range"), names.indexOf("range") + 3)).toEqual([
      "range",
      "b7",
      "later",
    ]);
    for (const name of stopped) expect(names).toContain(name);
  });

  it.each(stopped)(
    "ends %s with the line and a non-zero code, and tears nothing down",
    async (name) => {
      const base = standIn();
      const { env, printed } = testEnv(base.exec);
      expect(await main(partB, ["run", name], env)).toBe(3);
      expect(printed).toEqual(["not complete: B7 not carried out"]);
      expect(base.calls).toEqual([]);
    },
  );

  it("still tears down", async () => {
    const { env, printed } = testEnv(standIn().exec);
    expect(await main(partB, ["run", "teardown"], env)).toBe(0);
    expect(printed[0]).toMatch(/^teardown: done in/);
  });
});

describe("the teardown", () => {
  /** A docker on which everything of the part is there, labelled with it, and `rm` removes nothing. */
  const stuck = standIn((args) => {
    const inspect = args[1] === "inspect" && args[0] !== "image";
    return inspect && args.includes("-f") ? { stdout: "a\n" } : undefined;
  });

  it("fails, and exits 1, when something is left", async () => {
    const { env, printed } = testEnv(stuck.exec);
    expect(await main([end], ["run", "teardown"], env)).toBe(1);
    expect(printed[0]).toMatch(/^teardown: failed \(left\) \{"left":\d+\}$/);
  });

  it("removes the later commit's image as well", async () => {
    const base = standIn();
    const { env } = testEnv(base.exec, { later: "/later" });
    await end.run(env, new AbortController().signal);
    const removed = base.calls.filter(({ args }) => args[0] === "image" && args[1] === "rm");
    expect(removed.map(({ args }) => args[2])).toEqual([
      "t24-next:0123456789ab",
      "t24-production:0123456789ab",
      "t24-next:0123456789ab-m",
    ]);
  });
});

describe("the counts file", () => {
  it("is accepted as the tests' made-up counts are", () => {
    expect(countsOf(counts)).toEqual(counts);
  });

  it.each([
    [{ ...counts, persons: 2 }, "counts: one person and one device"],
    [{ ...counts, events: 1 }, "counts: no events and no rejects"],
    [{ ...counts, positions: counts.largestDay }, "counts: positions do not fit the days"],
    [{ ...counts, timeZone: "UTC" }, "counts: a zone of one offset"],
    [{ ...counts, end: "yesterday" }, "counts: end"],
    [{ ...counts, seed: -1 }, "counts: seed is not a count"],
  ])("refuses %# and names the member, not its value", (file, message) => {
    expect(() => countsOf(file)).toThrow(message);
  });
});
