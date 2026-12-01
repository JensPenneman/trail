import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { publicRights } from "./support/public-rights";
import { createWorkingRole } from "./support/role";
import { connected, owner, roleName, roleScript } from "./support/server";

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "accepted",
    (error: { code?: string }) => error.code,
  );

let role: Awaited<ReturnType<typeof createWorkingRole>>;
const as = <T>(use: (client: pg.Client) => Promise<T>, database = "trail") =>
  connected(roleName, role.password, database, use);

beforeAll(async () => {
  role = await createWorkingRole();
});
afterAll(async () => {
  if ((await owner(`SELECT count(*) FROM pg_roles WHERE rolname = '${roleName}'`)) !== "0") {
    await role.drop();
  }
});

describe("create", () => {
  it("commits, and a check after it finds nothing", async () => {
    expect(role.created.code).toBe(0);
    expect(role.created.stdout).toBe("");
    const checked = await roleScript("check", role.verifier);
    expect([checked.code, checked.stdout]).toEqual([0, ""]);
  });

  it("makes a login role with the limits of the note, and VALID UNTIL, temp_file_limit set", async () => {
    expect(
      await owner(`SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit, rolcanlogin,
        rolconnlimit, rolvaliduntil FROM pg_roles WHERE rolname = '${roleName}'`),
    ).toBe("f|f|f|f|f|f|t|2|2027-03-01 00:00:00+00");
    expect(
      await owner(`SELECT array_to_string(array(SELECT unnest(setconfig) ORDER BY 1), ' ')
        FROM pg_db_role_setting WHERE setrole = '${roleName}'::regrole`),
    ).toBe(
      "TimeZone=UTC default_transaction_read_only=on idle_in_transaction_session_timeout=1min idle_session_timeout=10min statement_timeout=5min temp_file_limit=1GB transaction_timeout=30min",
    );
  });
});

/** The note's section 8, written out: the only columns the role may read, by table. */
const granted: Record<string, string> = {
  users: "id timezone",
  devices: "id user_id source pending_settings created_at updated_at",
  locations:
    "device_id recorded_at lat lon altitude speed course horizontal_accuracy vertical_accuracy speed_accuracy course_accuracy motion battery_level battery_state wifi extra received_at",
  visits: "device_id recorded_at arrived_at departed_at lat lon horizontal_accuracy extra",
  trips:
    "device_id started_at ended_at mode distance_m duration_s steps stopped_automatically start_location end_location extra",
  device_events: "device_id recorded_at action lat lon extra",
  ingest_rejects: "device_id received_at reason record",
  ingest_log: "id device_id received_at records locations duplicates visits trips events rejected",
  mirror_outbox:
    "id seq kind person_id device_id production_log_id answer_sha256 created_at refusals delivered_at set_aside_at peer_outcome peer_answer_sha256 payload_bytes",
  mirror_state: "enabled changed_at heartbeat_at failed_writes",
  mirror_log: "at event count",
};

describe("the grants", () => {
  it("are the columns of the note's list, from the catalog, and no others", async () => {
    const expected = Object.entries(granted)
      .flatMap(([table, columns]) => columns.split(" ").map((column) => `${table}.${column}`))
      .toSorted();
    const actual = (
      await owner(`SELECT table_name || '.' || column_name FROM information_schema.column_privileges
        WHERE grantee = '${roleName}' AND privilege_type = 'SELECT' AND table_schema = 'public'`)
    )
      .split("\n")
      .toSorted();
    expect(actual).toEqual(expected);
    expect(expected).toHaveLength(85);
  });
});

describe("the role's own login", () => {
  it("reads the granted columns and not payload nor users.email", async () => {
    const read = (text: string) => code(as((client) => client.query(text)));
    expect(await read("SELECT id, timezone FROM users")).toBe("accepted");
    expect(await read("SELECT count(*) FROM mirror_outbox")).toBe("accepted");
    expect(await read("SELECT payload FROM mirror_outbox")).toBe("42501");
    expect(await read("SELECT email FROM users")).toBe("42501");
    expect(await read("SELECT * FROM users")).toBe("42501");
  });

  it("is read-only by default, and refuses a write and a temporary table in a read-write transaction with 42501", async () => {
    const attempt = (text: string) =>
      code(
        as(async (client) => {
          expect((await client.query("SHOW default_transaction_read_only")).rows[0]).toEqual({
            default_transaction_read_only: "on",
          });
          await client.query("BEGIN READ WRITE");
          try {
            await client.query(text);
          } finally {
            await client.query("ROLLBACK");
          }
        }),
      );
    expect(await attempt("CREATE TEMP TABLE probe (x int)")).toBe("42501");
    expect(await attempt("INSERT INTO mirror_log (event) VALUES ('failing')")).toBe("42501");
    expect(await attempt("UPDATE mirror_state SET enabled = false")).toBe("42501");
    expect(await attempt("DELETE FROM ingest_rejects")).toBe("42501");
  });

  it("connects to production's database and to no other", async () => {
    expect(await code(as((client) => client.query("SELECT 1")))).toBe("accepted");
    expect(await code(as((client) => client.query("SELECT 1"), "postgres"))).toBe("42501");
    expect(await code(as((client) => client.query("SELECT 1"), "template1"))).toBe("42501");
  });

  it("has a wrong password refused", async () => {
    expect(await code(connected(roleName, `${role.password}0`, "trail", async () => {}))).toBe(
      "28P01",
    );
  });
});

describe("drop", () => {
  it("undoes create: the role and its sessions are gone, PUBLIC's rights are what they were", async () => {
    const url = new URL(inject("server").url);
    url.username = roleName;
    url.password = role.password;
    const open = new pg.Client({ connectionString: url.href });
    await open.connect();
    const ended = new Promise((resolve) =>
      open.on("error", (error) => resolve("code" in error ? error.code : undefined)),
    );
    expect(await publicRights()).not.toBe(inject("publicRights"));
    const dropped = await roleScript("drop", role.verifier);
    expect(dropped.code).toBe(0);
    expect(await ended).toBe("57P01");
    expect(await code(as((client) => client.query("SELECT 1")))).toBe("28P01");
    expect(await owner(`SELECT count(*) FROM pg_roles WHERE rolname = '${roleName}'`)).toBe("0");
    expect(await publicRights()).toBe(inject("publicRights"));
    expect((await roleScript("check", role.verifier)).stdout).toBe("role missing\n");
  });

  it("lets create, check, drop and create run again", async () => {
    const again = await roleScript("create", role.verifier);
    expect([again.code, again.stdout]).toEqual([0, ""]);
    expect((await roleScript("check", role.verifier)).code).toBe(0);
    await role.drop();
  });
});
