import { describe, expect, inject, test } from 'vitest';
import { psqlAs } from './psql-as.ts';
import { applyMigrations, startReal, variablesOf } from './real-runtime.ts';
import { composeServices, holdersOfMirrorKey, runRoles } from './roles.ts';

const server = inject('postgres');
const { containerId, passwords } = server;
const asSuperuser = async (sql: string, database = 'trail_next') => {
  const answer = await psqlAs(containerId, 'postgres', passwords.superuser, database, sql);
  expect(answer.code, answer.printed).toBe(0);
  return answer.printed.trim();
};
const asApp = (sql: string) => psqlAs(containerId, 'trail_app', passwords.app, 'trail_next', sql);

describe('the roles of the shadow on a real server, as its compose file makes them', () => {
  test('both roles log in and are neither superuser nor allowed to bypass row-level security; the owner owns the database, the application role may only connect to it', async () => {
    expect(
      await asSuperuser(
        "select rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication from pg_roles where rolname like 'trail\\_%' order by 1",
      ),
    ).toBe('trail_app|t|f|f|f|f|f\ntrail_owner|t|f|f|f|f|f');
    expect(
      await asSuperuser(
        "select pg_get_userbyid(datdba) from pg_database where datname = 'trail_next'",
      ),
    ).toBe('trail_owner');
    expect(
      await asSuperuser(
        "select has_database_privilege('trail_app', 'trail_next', 'CONNECT'), has_database_privilege('trail_app', 'trail_next', 'CREATE'), has_database_privilege('trail_app', 'trail_next', 'TEMP')",
      ),
    ).toBe('t|f|f');
    // nothing is granted to everyone on the three databases
    expect(
      await asSuperuser(
        "select count(*) from pg_database, aclexplode(datacl) where datname in ('trail_next', 'postgres', 'template1') and grantee = 0",
      ),
    ).toBe('0');
  });

  test('running the roles again changes nothing', async () => {
    const state =
      "select (select string_agg(rolname || rolsuper || rolbypassrls || rolcanlogin, ',' order by rolname) from pg_roles where rolname like 'trail\\_%'), (select string_agg(datname || datdba || coalesce(datacl::text, ''), ',' order by datname) from pg_database where datname in ('trail_next', 'postgres', 'template1')), (select count(*) from pg_auth_members)";
    const before = await asSuperuser(state);
    const again = await runRoles(server);
    expect(again.code, again.output).toBe(0);
    expect(await asSuperuser(state)).toBe(before);
    // and the passwords are still the ones of the run
    expect((await asApp('select 1')).code).toBe(0);
  });

  test('migrate and the start work with the roles; the application role owns nothing, cannot change the schema, cannot switch row-level security off, and cannot change or remove a stored event or ledger row', async () => {
    const variables = variablesOf(server, 'trail_next');
    await applyMigrations(variables);
    const app = await startReal(variables, 'all');
    try {
      // an ops program (a second process, role serve) starts beside the running app
      await (await startReal(variables, 'serve')).stop(1000);
      expect(
        await asSuperuser("select count(*) from pg_class where relowner = 'trail_app'::regrole"),
      ).toBe('0');
      expect(
        await asSuperuser(
          "select count(*) from pg_namespace where nspowner = 'trail_app'::regrole",
        ),
      ).toBe('0');
      const schemas = (
        await asSuperuser(
          "select nspname from pg_namespace where nspname not like 'pg\\_%' and nspname <> 'information_schema'",
        )
      ).split('\n');
      for (const schema of schemas) {
        expect(
          await asSuperuser(`select has_schema_privilege('trail_app', '${schema}', 'CREATE')`),
        ).toBe('f');
      }
      // the events of the app's data and of the control namespace, and the control namespace's ledger
      const appended = ['trail.kw_events', 'kw__control.kw_events', 'kw__control.kw_ledger'];
      for (const table of appended) {
        expect(await asSuperuser(`select to_regclass('${table}') is not null`), table).toBe('t');
      }
      const refused = async (sql: string) => {
        const answer = await asApp(sql);
        expect(answer.code, sql).not.toBe(0);
        expect(answer.printed, sql).toMatch(/permission denied|must be owner/);
      };
      await refused('create table made_up (id int)');
      await refused('create schema made_up');
      await refused('alter table trail.kw_events disable row level security');
      await refused('alter table trail.kw_events no force row level security');
      for (const table of appended) {
        const [schema = '', name = ''] = table.split('.');
        const column = await asSuperuser(
          `select column_name from information_schema.columns where table_schema = '${schema}' and table_name = '${name}' and is_identity = 'NO' order by ordinal_position limit 1`,
        );
        await refused(`update ${table} set ${column} = ${column}`);
        await refused(`delete from ${table}`);
        await refused(`truncate ${table}`);
        expect((await asApp(`select count(*) from ${table}`)).code, table).toBe(0);
      }
    } finally {
      await app.stop(1000);
    }
  });

  test("a start without the owner's url refuses as unsupported; a start with the superuser's url is refused", async () => {
    const variables = variablesOf(server, 'trail_next');
    await expect(
      startReal(
        Object.fromEntries(
          Object.entries(variables).filter(([name]) => name !== 'KEELWERK_OWNER_URL'),
        ),
      ),
    ).rejects.toMatchObject({
      code: 'core.unsupported',
    });
    const as = (password: string) =>
      variablesOf(
        server,
        'trail_next',
        { owner: password, app: password },
        { owner: 'postgres', app: 'postgres' },
      );
    await expect(startReal(as(passwords.superuser))).rejects.toThrow(/superuser|bypass/i);
  });
});

const variablesInCompose = (given: typeof passwords) =>
  Object.fromEntries([
    ['KEELWERK_OWNER_URL', `postgres://trail_owner:${given.owner}@trail-next-db:5432/trail_next`],
    ['KEELWERK_CONTROL_URL', `postgres://trail_app:${given.app}@trail-next-db:5432/trail_next`],
    ['KEELWERK_DATA_URL', `postgres://trail_app:${given.app}@trail-next-db:5432/trail_next`],
  ]);

describe("the shadow's compose file", () => {
  test("no service but db and roles holds the superuser's password, the roles hold no urls, and app, migrate and setup hold the three urls with the two roles", async () => {
    const services = await composeServices(passwords);
    const names = ['app', 'db', 'migrate', 'roles', 'setup'];
    expect(Object.keys(services).sort()).toEqual(names);
    const holds = (service: string, text: string) =>
      JSON.stringify(services[service]).includes(text);
    expect(names.filter((name) => holds(name, passwords.superuser))).toEqual(['db', 'roles']);
    expect(names.filter((name) => holds(name, passwords.owner))).toEqual([
      'app',
      'migrate',
      'roles',
      'setup',
    ]);
    expect(names.filter((name) => holds(name, passwords.app))).toEqual([
      'app',
      'migrate',
      'roles',
      'setup',
    ]);
    // the mirror key is in the one-shot that seals it into the backend, and nowhere else
    expect(await holdersOfMirrorKey(passwords)).toEqual(['setup']);
    for (const name of ['app', 'migrate', 'setup']) {
      const urls = Object.fromEntries(
        Object.entries(services[name]?.environment ?? {}).filter(
          ([variable]) => variable.startsWith('KEELWERK_') && variable.endsWith('_URL'),
        ),
      );
      // the urls the tests use: the owner for schema changes, the application role for everything else, one database
      expect(urls).toEqual(variablesInCompose(passwords));
    }
    expect(services.roles?.command.join('')).not.toMatch(
      new RegExp(`${passwords.owner}|${passwords.app}|${passwords.superuser}`),
    );
  });

  test("app, migrate, setup and roles are hardened alike, and the one-shots do not take the image's health check", async () => {
    const services = await composeServices(passwords);
    for (const name of ['app', 'migrate', 'setup', 'roles']) {
      expect(services[name]).toMatchObject({
        readOnly: true,
        capDrop: ['ALL'],
        securityOpt: ['no-new-privileges:true'],
        // `roles` also has one where its image declares a volume, so it makes no nameless one
        tmpfs: name === 'roles' ? ['/tmp', '/var/lib/postgresql'] : ['/tmp'],
      });
    }
    // a one-shot that has ended is never reported sick
    for (const name of ['migrate', 'setup', 'roles']) {
      expect(services[name]?.healthcheck).toEqual({ disable: true });
    }
  });
});
