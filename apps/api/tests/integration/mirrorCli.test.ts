import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/cli/runCli";
import { mirrorState } from "../../src/db/schema/mirror";
import { resetDatabase } from "../support/resetDatabase";
import { createTestContext, type TestContext } from "../support/testContext";
import { testEnvironment } from "../support/testEnvironment";

/** `trail mirror`: the switch at run time (no restart), the counts, the purge. */
const entryUrl = new URL("../../src/cli.ts", import.meta.url).href;
const canary = "CANARY-payload-51.55";

let t: TestContext;
let output: string[] = [];
let errors: string[] = [];

beforeAll(async () => {
  await resetDatabase();
  t = await createTestContext();
  for (const [name, value] of Object.entries(testEnvironment())) process.env[name] = value;
});
afterAll(async () => {
  await t.close();
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const name of ["MIRROR_TARGET_URL", "MIRROR_KEY", "MIRROR_KEY_ID"]) delete process.env[name];
});

const run = async (...argv: string[]) => {
  output = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation(
    (...p: unknown[]) => void output.push(p.map(String).join(" ")),
  );
  vi.spyOn(console, "error").mockImplementation(
    (...p: unknown[]) => void errors.push(p.map(String).join(" ")),
  );
  vi.spyOn(console, "table").mockImplementation(
    (rows: unknown) => void output.push(JSON.stringify(rows)),
  );
  return runCli(argv, entryUrl);
};
const enabled = async () => (await t.ctx.db.select().from(mirrorState))[0]?.enabled;
const configure = () => {
  process.env["MIRROR_TARGET_URL"] = "http://peer:8080";
  process.env["MIRROR_KEY"] = randomBytes(32).toString("base64");
  process.env["MIRROR_KEY_ID"] = "k1";
};

describe("trail mirror", () => {
  it("refuses `on` unless the variables are valid in this container, and `off` always works", async () => {
    expect(await run("mirror", "on")).toBe(2);
    expect(errors.join("\n")).toContain("missing or invalid");
    expect(await enabled()).toBe(false);
    process.env["MIRROR_KEY"] = "short";
    expect(await run("mirror", "on")).toBe(2);
    expect(await enabled()).toBe(false);
    configure();
    expect(await run("mirror", "on")).toBe(0);
    expect(await enabled()).toBe(true);
    delete process.env["MIRROR_KEY"];
    expect(await run("mirror", "off")).toBe(0);
    expect(await enabled()).toBe(false);
  });

  it("reports counts and codes only, never a payload, the target or the key", async () => {
    configure();
    await t.ctx.db.execute(sql`
      INSERT INTO mirror_outbox (kind, person_id, device_id, payload, payload_bytes, last_error)
      VALUES ('ingest', gen_random_uuid(), gen_random_uuid(), ${canary}, 20, 'timeout')
    `);
    expect(await run("mirror", "status")).toBe(0);
    const shown = output.join("\n");
    expect(JSON.parse(shown)).toMatchObject({
      switch: "off",
      variables: "valid",
      pending: 1,
      "pending bytes": "20",
      "last error": "timeout",
    });
    for (const secret of [canary, "peer:8080", process.env["MIRROR_KEY"] ?? "x"])
      expect(shown).not.toContain(secret);
  });

  it("purges the whole queue in pages, only with --yes", async () => {
    await t.ctx.db.execute(sql`
      INSERT INTO mirror_outbox (kind, person_id) SELECT 'erase_person', gen_random_uuid() FROM generate_series(1, 2500)
    `);
    expect(await run("mirror", "purge")).toBe(2);
    expect(
      (await t.ctx.db.execute(sql`SELECT count(*)::int AS n FROM mirror_outbox`)).rows[0],
    ).toMatchObject({ n: 2501 });
    expect(await run("mirror", "purge", "--yes")).toBe(0);
    expect(output.join("\n")).toBe("Removed 2501 queued rows.");
    expect(
      (await t.ctx.db.execute(sql`SELECT count(*)::int AS n FROM mirror_outbox`)).rows[0],
    ).toMatchObject({ n: 0 });
  });

  const queued = (delivered: boolean, count = 1) =>
    t.ctx.db.execute(sql`
      INSERT INTO mirror_outbox (kind, person_id, delivered_at)
      SELECT 'erase_person', gen_random_uuid(), ${delivered ? sql`now()` : sql`NULL`}
      FROM generate_series(1, ${count})
    `);
  const rowCount = async () =>
    Number(
      (await t.ctx.db.execute(sql`SELECT count(*)::int AS n FROM mirror_outbox`)).rows[0]?.["n"],
    );
  const status = async () => {
    await run("mirror", "status");
    return JSON.parse(output.join("\n")) as Record<string, unknown>;
  };

  it("refuses `on` while any row is undelivered: purge, switch on, then seed anew (R9 c)", async () => {
    await t.ctx.db.execute(sql`TRUNCATE mirror_outbox`);
    await t.ctx.db.update(mirrorState).set({ enabled: false });
    configure();
    await queued(false);
    expect(await run("mirror", "on")).toBe(2);
    expect(errors.join("\n")).toMatch(/purge.*switch on.*seed the shadow anew/);
    expect(await enabled()).toBe(false);
    await queued(true, 2);
    expect(await run("mirror", "purge", "--yes")).toBe(0);
    expect(await run("mirror", "on")).toBe(0);
    expect(output.join("\n")).toContain("Seed the shadow anew");
    expect(await enabled()).toBe(true);
  });

  it("allows `on` when only delivered rows remain", async () => {
    await t.ctx.db.execute(sql`TRUNCATE mirror_outbox`);
    await t.ctx.db.update(mirrorState).set({ enabled: false });
    configure();
    await queued(true, 3);
    expect(await run("mirror", "on")).toBe(0);
  });

  it("`off` stops and purges nothing by itself; status counts the rows waiting to be removed (R9 c)", async () => {
    await t.ctx.db.execute(sql`TRUNCATE mirror_outbox`);
    await queued(false, 2);
    await queued(true, 1);
    expect((await status())["rows waiting to be removed"]).toBe(0);
    expect(await run("mirror", "off")).toBe(0);
    expect(await rowCount()).toBe(3);
    expect((await status())["rows waiting to be removed"]).toBe(3);
  });

  it("says plainly that the shadow missed changes, how many and since when; `on` clears it (R9 e)", async () => {
    await t.ctx.db.execute(sql`TRUNCATE mirror_outbox`);
    expect((await status())["shadow stale"]).toBe("-");
    await t.ctx.db
      .update(mirrorState)
      .set({ enabled: false, failedWrites: 3, failedSince: new Date("2026-11-20T08:30:00Z") });
    expect((await status())["shadow stale"]).toBe(
      "YES: missed 3 changes since 2026-11-20T08:30Z: seed it anew",
    );
    configure();
    expect(await run("mirror", "on")).toBe(0);
    expect((await status())["shadow stale"]).toBe("-");
  });

  it("`on` while already on changes nothing, clears no mark and says so (N4)", async () => {
    await t.ctx.db.execute(sql`TRUNCATE mirror_outbox`);
    const marked = {
      enabled: true,
      failedWrites: 4,
      failedSince: new Date("2026-11-20T08:30:00Z"),
    };
    await t.ctx.db.update(mirrorState).set({ ...marked, heartbeatAt: null });
    configure();
    expect(await run("mirror", "on")).toBe(0);
    expect(output.join("\n")).toContain("already on");
    const [after] = await t.ctx.db.select().from(mirrorState);
    expect(after).toMatchObject(marked);
    expect(after?.heartbeatAt).toBeNull();
  });

  it("`purge --yes` while on is refused and removes nothing (N4)", async () => {
    await t.ctx.db.execute(sql`TRUNCATE mirror_outbox`);
    await t.ctx.db.update(mirrorState).set({ enabled: true });
    await queued(false, 2);
    expect(await run("mirror", "purge", "--yes")).toBe(2);
    expect(errors.join("\n")).toContain("mirror off");
    expect(await rowCount()).toBe(2);
    await t.ctx.db.update(mirrorState).set({ enabled: false });
    expect(await run("mirror", "purge", "--yes")).toBe(0);
    expect(await rowCount()).toBe(0);
  });

  it("answers an unknown command with the usage error", async () => {
    expect(await run("mirror")).toBe(2);
    expect(await run("mirror", "sideways")).toBe(2);
  });
});
