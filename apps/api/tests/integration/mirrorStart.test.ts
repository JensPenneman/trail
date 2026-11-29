import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { mirrorOutbox, mirrorState } from "../../src/db/schema/mirror";
import { agentFor, signUp } from "../support/authFlows";
import { createDevice } from "../support/deviceFlows";
import { overlandFixture } from "../support/overlandFixture";
import { resetDatabase } from "../support/resetDatabase";
import { SoftwareAuthenticator } from "../support/softwareAuthenticator";
import { createTestContext } from "../support/testContext";
import { testEnvironment } from "../support/testEnvironment";

/*
 * R3: "no mirror variable can stop the app from starting". The server's entry, as the
 * image runs it (here from the sources through tsx), started with every kind of bad
 * value, reaches "listening", answers its liveness probe and stops cleanly. The wait
 * is for the log line or the exit of the process, not for a time.
 */
const apiRoot = fileURLToPath(new URL("../..", import.meta.url));
const good = randomBytes(32).toString("base64");

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

const variants: [string, Record<string, string>][] = [
  ["nothing set", {}],
  [
    "valid values, the target unreachable",
    { MIRROR_TARGET_URL: "http://nowhere:9", MIRROR_KEY: good, MIRROR_KEY_ID: "k1" },
  ],
  [
    "a bad target",
    { MIRROR_TARGET_URL: "https://x.example/p?q", MIRROR_KEY: good, MIRROR_KEY_ID: "k1" },
  ],
  [
    "a bad key",
    { MIRROR_TARGET_URL: "http://nowhere:9", MIRROR_KEY: "!!not base64!!", MIRROR_KEY_ID: "k1" },
  ],
  [
    "a bad key id",
    { MIRROR_TARGET_URL: "http://nowhere:9", MIRROR_KEY: good, MIRROR_KEY_ID: "a b" },
  ],
  // R9 a: a label the URL parser reads as an address, or throws on, never stops the start.
  ...["08", "4294967296", "99999999999", "2130706433", "0x7f000001", "[::1]"].map(
    (host): [string, Record<string, string>] => [
      `the address-like target ${host}`,
      { MIRROR_TARGET_URL: `http://${host}:8080`, MIRROR_KEY: good, MIRROR_KEY_ID: "k1" },
    ],
  ),
  ["empty strings", { MIRROR_TARGET_URL: "", MIRROR_KEY: "", MIRROR_KEY_ID: "" }],
  [
    "huge values",
    {
      MIRROR_TARGET_URL: "x".repeat(100_000),
      MIRROR_KEY: "y".repeat(100_000),
      MIRROR_KEY_ID: "z".repeat(100_000),
    },
  ],
];

beforeAll(resetDatabase);

/** The server's entry on a free port; `listening` is true at "Trail API listening", false if it exits first. */
function startEntry(env: Record<string, string>) {
  return freePort().then((port) => {
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
      cwd: apiRoot,
      env: {
        ...process.env,
        ...testEnvironment({
          LOG_LEVEL: "info",
          HOST: "127.0.0.1",
          PORT: String(port),
          PROCESSING_ROLE: "api",
        }),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr?.on("data", () => {});
    const lines: string[] = [];
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    const listening = new Promise<boolean>((resolve) => {
      if (child.stdout === null) return resolve(false);
      createInterface({ input: child.stdout }).on("line", (line) => {
        lines.push(line);
        if (line.includes("Trail API listening")) resolve(true);
      });
      void exited.then(() => resolve(false));
    });
    return { port, child, lines, exited, listening };
  });
}

describe("the first upload after a start (N1)", () => {
  it("is queued when the switch is on and the variables are valid", async () => {
    const t = await createTestContext();
    const owner = agentFor(t.app);
    await signUp(owner, new SoftwareAuthenticator(), "first@example.com");
    const phone = await createDevice(owner, { name: "iPhone" });
    // A sign of life far ahead: this start is no gap, and the job that reads the switch has not run.
    await t.ctx.db
      .update(mirrorState)
      .set({ enabled: true, heartbeatAt: new Date("2999-01-01T00:00:00Z") });
    const entry = await startEntry({
      MIRROR_TARGET_URL: "http://nowhere:9",
      MIRROR_KEY: good,
      MIRROR_KEY_ID: "k1",
    });
    try {
      expect(await entry.listening).toBe(true);
      const answer = await fetch(`http://127.0.0.1:${entry.port}/api/overland`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${phone.credentials.accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(overlandFixture()),
      });
      expect(answer.status).toBe(200);
      const queued = await t.ctx.db.select().from(mirrorOutbox);
      expect(queued.map((r) => r.kind)).toEqual(["ingest"]);
      entry.child.kill("SIGTERM");
      expect(await entry.exited).toBe(0);
    } finally {
      entry.child.kill("SIGKILL");
      await t.close();
    }
  });
});

describe("the server's entry with the mirror's variables", () => {
  it.each(variants)("starts, serves and stops with %s", async (_name, env) => {
    const { port, child, lines, exited, listening } = await startEntry(env);
    try {
      expect(await listening).toBe(true);
      expect((await fetch(`http://127.0.0.1:${port}/api/health/live`)).status).toBe(200);
      child.kill("SIGTERM");
      expect(await exited).toBe(0);
      const text = lines.join("\n");
      for (const value of Object.values(env))
        if (value.length > 3) expect(text).not.toContain(value);
    } finally {
      child.kill("SIGKILL");
    }
  });
});
