import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migratedPool } from "./support/migrated-pool";
import { createWorkingRole } from "./support/role";
import { type Run, run } from "./support/run";
import { owner, roleName, roleScript } from "./support/server";
import { docker, startStandIn, startThrowaway } from "./support/throwaway";

const text = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const operations = text("docs/operations.md");
const architecture = text("docs/architecture.md");
const compose = text("deploy/compose.yaml");

const section = (heading: string) =>
  operations.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";
const blocks = (markdown: string) =>
  [...markdown.matchAll(/```sh\n([\s\S]*?)```/g)].map((found) => found[1] ?? "");
const theOne = (what: string, found: string[]): string => {
  if (found.length !== 1) throw new Error(`the operations document holds ${found.length} ${what}`);
  return found[0] ?? "";
};
/** The options of every `pg_dump` in a text, without the file's name. */
const dumpOptions = (markdown: string) =>
  [...markdown.matchAll(/pg_dump((?: --[\w-]+(?:=\S*)?)+)/g)].map((found) =>
    (found[1] ?? "").split(" ").filter((option) => option !== "" && !option.startsWith("--file=")),
  );

const prose = section("Backups").replace(/\s+/g, " ");
const backups = blocks(section("Backups"));
const dumpBlock = theOne(
  "blocks that dump",
  backups.filter((block) => block.includes("pg_dump")),
);
const restoreBlock = theOne(
  "blocks that restore",
  backups.filter((block) => block.includes("pg_restore")),
);
const upgrade = section("Postgres major upgrade");
const upgradeStop = /`(docker stop [^`]+)`/.exec(upgrade)?.[1] ?? "";
const documentedDump = /\/backups\/trail-\S+\.dump/.exec(restoreBlock)?.[0] ?? "";
/** The command before the change, with the options the check found failing. */
const oldRestore = `docker exec launchway-trail-backup-1 pg_restore --clean --if-exists --single-transaction --no-privileges --dbname=trail ${documentedDump}`;

const names = {
  app: "launchway-trail-app-1",
  worker: "launchway-trail-worker-1",
  backup: "launchway-trail-backup-1",
};
const rowCounts = `SELECT format('%s.%s %s', schemaname, tablename,
    (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', schemaname, tablename), false, true, '')))[1])
  FROM pg_tables WHERE schemaname IN ('public', 'drizzle') ORDER BY 1`;
const madeUpRows = `
INSERT INTO users (email, display_name, webauthn_user_id, timezone)
  SELECT 'p' || n || '@example.test', 'p' || n, decode(md5(n::text), 'hex'), 'UTC' FROM generate_series(1, 3) n;
INSERT INTO devices (user_id, name, device_key, token_hash, token_hint)
  SELECT id, 'd', md5(id::text), md5(id::text || 't'), 'hint' FROM users;
INSERT INTO locations (device_id, recorded_at, lat, lon)
  SELECT d.id, '2026-01-01T00:00:00Z'::timestamptz + make_interval(secs => s), 50.8, 4.3
  FROM devices d, generate_series(1, 4) s;
INSERT INTO osm_ways (id, source, kind, tags, nodes, geometry, min_lat, min_lon, max_lat, max_lon, fetched_at)
  SELECT n, 'overpass', 'road', '{}', ARRAY[n, n + 1], '\\x00', 0, 0, 1, 1, now() FROM generate_series(1, 2) n`;
const changedRows = `
DELETE FROM locations;
INSERT INTO users (email, display_name, webauthn_user_id, timezone)
  VALUES ('later@example.test', 'later', decode(md5('later'), 'hex'), 'UTC')`;

let folder: string;
let source: Awaited<ReturnType<typeof startThrowaway>>;
let role: Awaited<ReturnType<typeof createWorkingRole>>;
let standIns: Awaited<ReturnType<typeof startStandIn>>[];
const stops: Array<() => Promise<void>> = [];

/** A new server after its first deploy: production's migrations are there, nothing else. */
async function deployed() {
  const server = await startThrowaway();
  stops.push(server.stop);
  await (await migratedPool(server.url)).end();
  return server;
}

/** The document's commands, one line at a time as an operator types them, until one fails. */
async function carryOut(block: string, backup: string): Promise<Run> {
  const [app, worker] = standIns.map((standIn) => standIn.container);
  const done: Run = { code: 0, stdout: "", stderr: "" };
  for (const line of block.split("\n").filter((each) => each !== "")) {
    const command = line
      .replaceAll(names.app, app ?? "")
      .replaceAll(names.worker, worker ?? "")
      .replaceAll(names.backup, `-e PGUSER=trail -e PGDATABASE=trail ${backup}`);
    const result = await run("sh", ["-c", command]);
    done.code = result.code;
    done.stdout += result.stdout;
    done.stderr += result.stderr;
    if (result.code !== 0) break;
  }
  return done;
}

/** The document's dump command on the source; the file is put in `container` where the restore reads it. */
async function dumpTo(container: string): Promise<void> {
  const made = await carryOut(dumpBlock, source.container);
  expect([made.code, made.stderr]).toEqual([0, ""]);
  const newest = await docker("exec", source.container, "sh", "-c", "ls -t /backups/trail-*.dump");
  const local = join(folder, "dump");
  await docker("cp", `${source.container}:${newest.split("\n")[0]}`, local);
  await docker("exec", container, "mkdir", "-p", "/backups");
  await docker("cp", local, `${container}:${documentedDump}`);
}

const counts = (container: string) => owner(rowCounts, container);
/** Whether the stand-ins of `app` and `worker` run, and since when. */
const standInStates = () =>
  Promise.all(
    standIns.map((standIn) =>
      docker("inspect", "-f", "{{.State.Running}} {{.State.StartedAt}}", standIn.container),
    ),
  );
const running = async () => {
  await docker("start", ...standIns.map((standIn) => standIn.container));
  return standInStates();
};

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "compare-restore-"));
  source = await startThrowaway();
  stops.push(source.stop);
  await (await migratedPool(source.url)).end();
  await owner(madeUpRows, source.container);
  role = await createWorkingRole(source.container);
  await docker("exec", source.container, "mkdir", "-p", "/backups");
  standIns = [await startStandIn(), await startStandIn()];
  stops.push(...standIns.map((standIn) => standIn.stop));
});
afterAll(async () => {
  await Promise.all(stops.map((stop) => stop()));
  role?.forget();
  rmSync(folder, { recursive: true, force: true });
});

describe("the operations document's restore", () => {
  it("keeps the option that leaves access rights out on every restore line", () => {
    const lines = operations
      .split("\n")
      .filter((line) => line.includes("pg_restore") && line.includes("--dbname"));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toContain("--no-privileges");
  });

  it("is described in one place: the architecture document points to it", () => {
    expect(architecture).not.toContain("--single-transaction");
    expect(architecture).toContain("How to restore is in `docs/operations.md`");
  });

  it("dumps with the options of the deploy files", () => {
    const deployed = dumpOptions(compose);
    expect(deployed).toHaveLength(2);
    expect(dumpOptions(dumpBlock)).toHaveLength(1);
    expect(
      new Set([...deployed, ...dumpOptions(dumpBlock)].map((options) => options.join(" "))),
    ).toEqual(new Set(["--format=custom"]));
  });

  it("is needed: the old command cannot restore over Trail's schema, and restores nothing", async () => {
    const target = await deployed();
    await dumpTo(target.container);
    await owner(changedRows, target.container);
    const before = await counts(target.container);
    const result = await carryOut(oldRestore, target.container);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('cannot drop inherited constraint "osm_ways_overpass_pkey"');
    expect(await counts(target.container)).toBe(before);
  });

  it("needs the option that leaves access rights out where the comparer's role does not exist", async () => {
    const target = await deployed();
    await dumpTo(target.container);
    await running();
    const result = await carryOut(restoreBlock.replace(" --no-privileges", ""), target.container);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`role "${roleName}" does not exist`);
    const tables = "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'";
    expect(await owner(tables, target.container)).toBe("0");
  });

  it("restores into the running deployment, and the role is made again after its drop", async () => {
    const before = await running();
    await dumpTo(source.container);
    const rows = await counts(source.container);
    await owner(changedRows, source.container);
    expect(await counts(source.container)).not.toBe(rows);
    const open = new pg.Client({ connectionString: source.url });
    open.on("error", () => undefined);
    await open.connect();
    try {
      const result = await carryOut(restoreBlock, source.container);
      expect([result.code, result.stderr]).toEqual([0, ""]);
      expect(result.stdout).toContain("DROP DATABASE\nCREATE DATABASE");
      await expect(open.query("SELECT 1")).rejects.toThrow();
    } finally {
      await open.end().catch(() => undefined);
    }
    expect(await counts(source.container)).toBe(rows);
    const after = await standInStates();
    after.forEach((state, index) => {
      expect(state).toMatch(/^true /);
      expect(state).not.toBe(before[index]);
    });

    // the role outlived the database, without its rights: create alone is refused, drop then create is not
    expect(prose).toContain(
      "where the role still exists (a restore into the running deployment), first in its `drop` mode, then in its `create` mode",
    );
    const make = (mode: string) => roleScript(mode, role.verifier, {}, source.container);
    expect((await make("create")).stderr).toContain("42710");
    expect((await make("drop")).code).toBe(0);
    expect((await make("create")).code).toBe(0);
    expect((await make("check")).code).toBe(0);
  });

  it("restores on a new server after its first deploy, and the role is made there", async () => {
    const target = await deployed();
    await dumpTo(target.container);
    const rows = await counts(source.container);
    const roles = `SELECT count(*) FROM pg_roles WHERE rolname = '${roleName}'`;
    expect(await owner(roles, target.container)).toBe("0");
    await running();
    const result = await carryOut(restoreBlock, target.container);
    expect([result.code, result.stderr]).toEqual([0, ""]);
    expect(rows).toContain("public.locations 12");
    expect(await counts(target.container)).toBe(rows);
    expect(prose).toContain(
      "on a server without it (a new server, a new Postgres major), in its `create` mode",
    );
    expect((await roleScript("create", role.verifier, {}, target.container)).code).toBe(0);
  });

  it("restores at the major upgrade's step 4, with the app and worker stopped at step 1", async () => {
    expect(upgrade).toContain('as under "Restore"');
    const target = await deployed();
    await running();
    const stopped = await carryOut(upgradeStop, source.container);
    expect([stopped.code, stopped.stderr]).toEqual([0, ""]);
    for (const state of await standInStates()) expect(state).toMatch(/^false /);
    await dumpTo(target.container);
    const rows = await counts(source.container);
    // step 3: the deployment starts the new database and the app and worker with it
    await running();
    const result = await carryOut(restoreBlock, target.container);
    expect([result.code, result.stderr]).toEqual([0, ""]);
    expect(await counts(target.container)).toBe(rows);
    for (const state of await standInStates()) expect(state).toMatch(/^true /);
  });
});
