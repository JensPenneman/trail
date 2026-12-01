import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publicRights } from "./support/public-rights";
import { createRole, createWorkingRole } from "./support/role";
import { owner, roleName, roleScript } from "./support/server";

let role: Awaited<ReturnType<typeof createRole>>;
beforeAll(async () => {
  role = await createWorkingRole();
});
afterAll(async () => role.drop());

const r = roleName;
/** Something done to the cluster by hand, what the check must say about it, and how it is undone. */
const changes: [string, string, string, string][] = [
  [
    "a column taken away",
    `REVOKE SELECT (timezone) ON users FROM ${r}`,
    "select missing: users.timezone",
    `GRANT SELECT (timezone) ON users TO ${r}`,
  ],
  [
    "a column added",
    `GRANT SELECT (email) ON users TO ${r}`,
    "select extra: users.email",
    `REVOKE SELECT (email) ON users FROM ${r}`,
  ],
  [
    "payload added",
    `GRANT SELECT (payload) ON mirror_outbox TO ${r}`,
    "select extra: mirror_outbox.payload",
    `REVOKE SELECT (payload) ON mirror_outbox FROM ${r}`,
  ],
  [
    "a table added",
    `GRANT SELECT ON api_tokens TO ${r}`,
    "select extra: api_tokens.token_hash",
    `REVOKE SELECT ON api_tokens FROM ${r}`,
  ],
  [
    "INSERT",
    `GRANT INSERT ON mirror_log TO ${r}`,
    "INSERT on mirror_log.at",
    `REVOKE INSERT ON mirror_log FROM ${r}`,
  ],
  [
    "UPDATE of a column",
    `GRANT UPDATE (enabled) ON mirror_state TO ${r}`,
    "UPDATE on mirror_state.enabled",
    `REVOKE UPDATE ON mirror_state FROM ${r}`,
  ],
  [
    "DELETE",
    `GRANT DELETE ON ingest_rejects TO ${r}`,
    "DELETE on ingest_rejects",
    `REVOKE DELETE ON ingest_rejects FROM ${r}`,
  ],
  [
    "TRUNCATE",
    `GRANT TRUNCATE ON locations TO ${r}`,
    "TRUNCATE on locations",
    `REVOKE TRUNCATE ON locations FROM ${r}`,
  ],
  [
    "TEMP given back to PUBLIC",
    "GRANT TEMP ON DATABASE trail TO PUBLIC",
    "can make temporary tables in trail",
    "REVOKE TEMP ON DATABASE trail FROM PUBLIC",
  ],
  [
    "TEMP given to the role",
    `GRANT TEMP ON DATABASE trail TO ${r}`,
    "temporary table not refused with 42501: PX001",
    `REVOKE TEMP ON DATABASE trail FROM ${r}`,
  ],
  [
    "CONNECT given back to PUBLIC",
    "GRANT CONNECT ON DATABASE postgres TO PUBLIC",
    "can connect to postgres",
    "REVOKE CONNECT ON DATABASE postgres FROM PUBLIC",
  ],
  [
    "CONNECT given to the role",
    `GRANT CONNECT ON DATABASE template1 TO ${r}`,
    "can connect to template1",
    `REVOKE CONNECT ON DATABASE template1 FROM ${r}`,
  ],
  [
    "CONNECT taken from the role",
    `REVOKE CONNECT ON DATABASE trail FROM ${r}; REVOKE CONNECT ON DATABASE trail FROM PUBLIC`,
    "cannot connect to trail",
    "GRANT CONNECT ON DATABASE trail TO PUBLIC",
  ],
  [
    "CREATE in public",
    `GRANT CREATE ON SCHEMA public TO ${r}`,
    "can create in schema public",
    `REVOKE CREATE ON SCHEMA public FROM ${r}`,
  ],
  [
    "a membership",
    `CREATE ROLE other_probe; GRANT other_probe TO ${r}`,
    "has a role membership",
    "DROP ROLE other_probe",
  ],
  [
    "a setting changed",
    `ALTER ROLE ${r} SET statement_timeout = '1h'`,
    "setting missing: statement_timeout=5min",
    `ALTER ROLE ${r} SET statement_timeout = '5min'`,
  ],
  [
    "a setting added",
    `ALTER ROLE ${r} SET work_mem = '1GB'`,
    "setting extra: work_mem=1GB",
    `ALTER ROLE ${r} RESET work_mem`,
  ],
  [
    "a setting for one database",
    `ALTER ROLE ${r} IN DATABASE trail SET statement_timeout = 0`,
    "setting in database trail: statement_timeout=0",
    `ALTER ROLE ${r} IN DATABASE trail RESET statement_timeout`,
  ],
  [
    "UPDATE of a sequence",
    `GRANT USAGE, SELECT, UPDATE ON SEQUENCE mirror_outbox_seq_seq TO ${r}`,
    "privilege outside the list: sequence mirror_outbox_seq_seq",
    `REVOKE ALL ON SEQUENCE mirror_outbox_seq_seq FROM ${r}`,
  ],
  [
    "a table of another schema",
    `GRANT USAGE ON SCHEMA drizzle TO ${r}; GRANT SELECT ON drizzle.__drizzle_migrations TO ${r}`,
    "privilege outside the list: schema drizzle",
    `REVOKE ALL ON drizzle.__drizzle_migrations FROM ${r}; REVOKE ALL ON SCHEMA drizzle FROM ${r}`,
  ],
  [
    "USAGE and CREATE on a new schema",
    `CREATE SCHEMA extra_probe; GRANT USAGE, CREATE ON SCHEMA extra_probe TO ${r}`,
    "privilege outside the list: schema extra_probe",
    "DROP SCHEMA extra_probe",
  ],
  [
    "a connection limit",
    `ALTER ROLE ${r} CONNECTION LIMIT 3`,
    "role attributes differ",
    `ALTER ROLE ${r} CONNECTION LIMIT 2`,
  ],
  ["CREATEDB", `ALTER ROLE ${r} CREATEDB`, "role attributes differ", `ALTER ROLE ${r} NOCREATEDB`],
  [
    "no expiry",
    `ALTER ROLE ${r} VALID UNTIL 'infinity'`,
    "role attributes differ",
    `ALTER ROLE ${r} VALID UNTIL '2027-03-01 00:00:00+00'`,
  ],
];

describe("check", () => {
  it.each(changes)(
    "fails on %s, and is empty again once it is undone",
    async (_, change, finding, undo) => {
      await owner(change);
      const failed = await roleScript("check", role.verifier);
      expect(failed.code).not.toBe(0);
      expect(failed.stdout.split("\n")).toContain(finding);
      await owner(undo);
      const empty = await roleScript("check", role.verifier);
      expect([empty.code, empty.stdout]).toEqual([0, ""]);
    },
  );
});

describe("create, when the check finds something", () => {
  it.each([
    [{ transaction_timeout: "0" }, "transaction_timeout must be above 0 and at most 1800000 ms: 0"],
    [
      { transaction_timeout: "31min" },
      "transaction_timeout must be above 0 and at most 1800000 ms: 31min",
    ],
    [{ temp_file_limit: "-1" }, "temp_file_limit must be above 0 and at most 4194304 kB: -1"],
    [{ temp_file_limit: "5GB" }, "temp_file_limit must be above 0 and at most 4194304 kB: 5GB"],
  ])("refuses the limits %j with a finding, and leaves no role", async (settings, finding) => {
    await role.drop();
    try {
      const again = await createRole(settings);
      again.forget();
      expect([again.created.code === 0, again.created.stdout]).toEqual([false, `${finding}\n`]);
      expect(await owner(`SELECT count(*) FROM pg_roles WHERE rolname = '${roleName}'`)).toBe("0");
    } finally {
      role = await createWorkingRole();
    }
  });

  it("leaves no role and no revoke behind: a third database admits connections", async () => {
    await role.drop();
    await owner("CREATE DATABASE third_probe");
    const before = await publicRights();
    try {
      const again = await createRole();
      again.forget();
      expect(again.created.code).not.toBe(0);
      expect(again.created.stdout).toBe("can connect to third_probe\n");
      expect(await owner(`SELECT count(*) FROM pg_roles WHERE rolname = '${roleName}'`)).toBe("0");
      expect(await publicRights()).toBe(before);
    } finally {
      await owner("DROP DATABASE third_probe");
      role = await createWorkingRole();
    }
  });
});
