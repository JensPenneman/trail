import { createHash } from "node:crypto";
import { remoteSettingsPresets } from "@trail/contracts/remoteSettings";
import { describe, expect, it } from "vitest";
import { presetSettings } from "../../../apps/api/src/overland/overlandPresets.ts";
import { readFacts } from "../judge-facts.ts";
import { okAnswer, presetAnswers } from "../judge-presets.ts";
import { judgeRun } from "../judge-run.ts";
import { emptyState } from "../judge-state.ts";
import { dutyLimitS, judged, now } from "./support/judging.ts";
import { facts, stream, syncOf } from "./support/stream.ts";

const quiet = facts();
const shadowWith = (over: object) => facts({ shadow: { ...quiet.shadow, ...over } });
const hostWith = (over: object) => facts({ host: { ...quiet.host, ...over } });
const causes = (given: ReturnType<typeof facts> | null, state = emptyState(), scenario = {}) =>
  judged(scenario, state, undefined, given).record.causes;
const before = {
  image: "image-s",
  startedMark: "b".repeat(64),
  bootMark: "a".repeat(64),
  syncFailed: false,
};

describe("the causes of the host and the containers, each judged (section 4)", () => {
  it("names nothing while the host and the containers are as before", () => {
    expect(causes(quiet, { ...emptyState(), facts: before })).toEqual({ s1: [], s2: [] });
  });

  it.each([
    [
      "free space of Docker's drive below 20 GB",
      hostWith({ diskFreeGb: 19.9 }),
      hostWith({ diskFreeGb: 20 }),
      "disk",
    ],
    [
      "memory for Docker below 2 GiB",
      hostWith({ memAvailMb: 2047 }),
      hostWith({ memAvailMb: 2048 }),
      "memory",
    ],
    ["any swap in use", hostWith({ swapUsedMb: 1 }), hostWith({ swapUsedMb: 0 }), "memory"],
    [
      "error lines in the shadow's log",
      shadowWith({ errorLines: 1 }),
      shadowWith({ errorLines: 0 }),
      "errors",
    ],
    [
      "a changed image of the shadow (a deploy)",
      shadowWith({ image: "image-new" }),
      quiet,
      "deploy",
    ],
  ])("names %s and not the value next to it", (_name, over, fine, cause) => {
    const state = { ...emptyState(), facts: before };
    expect(causes(over, state).s1).toEqual([cause]);
    expect(causes(over, state).s2).toEqual([cause]);
    expect(causes(fine, state).s1).toEqual([]);
  });

  it("names a restart of the shadow only when the host did not restart and the image is the same", () => {
    const started = shadowWith({ started: { hour: "2026-12-05T09", mark: "d".repeat(64) } });
    const state = { ...emptyState(), facts: before };
    expect(causes(started, state).s1).toEqual(["restart"]);
    expect(
      causes(
        facts({
          ...started,
          host: { ...quiet.host, boot: { hour: "2026-12-05T08", mark: "e".repeat(64) } },
        }),
        state,
      ).s1,
    ).toEqual([]);
  });

  it("names the sync when it failed at two runs in a row, or when the last one read more than two hours ago", () => {
    const failing = facts({ sync: { code: 1 } });
    expect(causes(failing, { ...emptyState(), facts: before }).s1).toEqual([]);
    const next = judged({}, { ...emptyState(), facts: before }, undefined, failing).state;
    expect(next.facts?.syncFailed).toBe(true);
    expect(causes(failing, next).s1).toEqual(["sync"]);
    expect(causes(facts({ sync: { code: 0 } }), next).s1).toEqual([]);
    const read = (readAt: string) => ({ shadow: { head: { sync: syncOf(readAt, readAt) } } });
    expect(causes(quiet, emptyState(), read("2026-12-05T08:45:00.000Z")).s1).toEqual([]);
    expect(causes(quiet, emptyState(), read("2026-12-05T08:44:59.000Z")).s1).toEqual(["sync"]);
  });

  it.each([1, 16, 125])(
    "counts a sync stage that ended with code %i as failed, and names it at the second run",
    (code) => {
      const failing = facts({ sync: { code } });
      const first = judged({}, { ...emptyState(), facts: before }, undefined, failing).state;
      expect(first.facts?.syncFailed).toBe(true);
      expect(causes(failing, first).s1).toEqual(["sync"]);
    },
  );

  it("takes a sync that went through with refused lines (exit code 2) for no failure: no cause at any run, the lines flagged", () => {
    const refusing = facts({ sync: { code: 2 } });
    const first = judged({}, { ...emptyState(), facts: before }, undefined, refusing).state;
    expect(first.facts?.syncFailed).toBe(false);
    const again = judged(
      {
        shadow: {
          head: { sync: syncOf("2026-12-05T10:00:00.000Z", "2026-12-05T10:00:05.000Z", 3) },
        },
      },
      first,
      undefined,
      refusing,
    );
    expect(again.record.causes).toEqual({ s1: [], s2: [] });
    expect(again.record).toMatchObject({ result: "compared", refusedSyncLines: 3 });
  });

  it.each([
    ["facts that are not an object", () => []],
    ["no host", (f: Record<string, unknown>) => ({ ...f, host: 1 })],
    [
      "a host without a number",
      (f: Record<string, unknown>) => ({ ...f, host: { ...quiet.host, swapUsedMb: "0" } }),
    ],
    [
      "a boot stamp without its hour",
      (f: Record<string, unknown>) => ({ ...f, host: { ...quiet.host, boot: { mark: "a" } } }),
    ],
    [
      "a boot stamp without its mark",
      (f: Record<string, unknown>) => ({ ...f, host: { ...quiet.host, boot: { hour: "h" } } }),
    ],
    [
      "a boot that is not an object",
      (f: Record<string, unknown>) => ({ ...f, host: { ...quiet.host, boot: [] } }),
    ],
    [
      "a container without an image",
      (f: Record<string, unknown>) => ({ ...f, shadow: { ...quiet.shadow, image: 1 } }),
    ],
    [
      "a container without a status",
      (f: Record<string, unknown>) => ({ ...f, production: { ...quiet.production, status: 1 } }),
    ],
    [
      "a container with a restart count that is no number",
      (f: Record<string, unknown>) => ({ ...f, shadow: { ...quiet.shadow, restarts: "0" } }),
    ],
    [
      "a container without a start",
      (f: Record<string, unknown>) => ({ ...f, shadow: { ...quiet.shadow, started: null } }),
    ],
    [
      "a container with a finish that is neither null nor a stamp",
      (f: Record<string, unknown>) => ({
        ...f,
        shadow: { ...quiet.shadow, finished: { hour: "h" } },
      }),
    ],
  ])("refuses a facts file with %s", (_name, make) => {
    expect(readFacts(JSON.stringify(make(quiet as unknown as Record<string, unknown>)))).toBeNull();
  });

  it("names a missing or unreadable facts file, and reads only a file as the task script writes it", () => {
    expect(causes(null).s1).toEqual(["facts"]);
    expect(readFacts(JSON.stringify(quiet))).toEqual(quiet);
    for (const text of [null, "", "{", "[]", JSON.stringify({ ...quiet, shadow: { id: 1 } })])
      expect(readFacts(text)).toBeNull();
  });

  it("reads the file the task script wrote on a stand-in for docker (a run of PowerShell 7 on made-up answers)", () => {
    const written =
      '{"sync":{"code":0,"line":"counts"},"host":{"memAvailMb":4000.0,"diskFreeGb":80.0,"swapUsedMb":0.0,"shutdown":null,"boot":{"mark":"459b3382c5ea9757407d96620fc3ba161ae222c3699cc0be7421c67fa2851831","hour":"2026-12-05T08"}},"production":{"status":"running","finished":null,"id":"abc123","started":{"mark":"f14dd5aa8c008a6f6f6fdcfa7ee28cc9f330b948aa49ce1c83a788840d2586e4","hour":"2026-12-05T10"},"restarts":0,"image":"sha256:img1"},"shadow":{"status":"running","finished":null,"id":"abc123","started":{"mark":"f14dd5aa8c008a6f6f6fdcfa7ee28cc9f330b948aa49ce1c83a788840d2586e4","hour":"2026-12-05T10"},"restarts":0,"image":"sha256:img1","errorLines":1}}';
    expect(readFacts(written)).toMatchObject({
      host: { diskFreeGb: 80 },
      shadow: { image: "sha256:img1", errorLines: 1 },
      sync: { code: 0 },
    });
  });

  it("tells production's or the shadow's being down from the container states, for an empty stream", () => {
    const record = (text: string, given: ReturnType<typeof facts>) =>
      judgeRun({ text, facts: given, state: emptyState(), now, dutyLimitS }).record;
    const down = record("", facts({ production: { ...quiet.production, status: "exited" } }));
    expect(down).toMatchObject({ result: "not-comparable", side: "production", reason: "down" });
    expect(record("", quiet)).toMatchObject({ side: "production", reason: "no_stream" });
    expect(record("", facts({ shadow: { ...quiet.shadow, status: "exited" } }))).toMatchObject({
      side: "shadow",
      reason: "down",
    });
    // the report program answers an empty production side with one s.error
    const silence = `${JSON.stringify({ line: "s.error", code: "no_end" })}\n`;
    expect(record(silence, quiet)).toMatchObject({ side: "production", reason: "no_stream" });
    const silent = record(
      stream({ shadow: "none" }),
      facts({ shadow: { ...quiet.shadow, status: "exited" } }),
    );
    expect(silent).toMatchObject({ side: "shadow", reason: "down" });
  });
});

describe("the five answers production gives an upload", () => {
  it("are the SHA-256 of production's own answer texts: `ok` and each of the four presets", () => {
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");
    expect(okAnswer).toBe(sha(JSON.stringify({ result: "ok" })));
    expect(presetAnswers).toEqual(
      remoteSettingsPresets.map((preset) =>
        sha(JSON.stringify({ result: "ok", set: presetSettings(preset) })),
      ),
    );
  });
});
