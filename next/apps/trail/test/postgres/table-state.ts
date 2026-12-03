import { psqlAs } from './psql-as.ts';
import type { PostgresServer } from './server.ts';

/** The tables whose rows are the shadow's own state: its data, its backend, tenant and domain, and the migration journals. */
const tables =
  "select schemaname || '.' || tablename from pg_tables where (schemaname = 'trail' and (tablename ~ '^(devices|people|tracks)__' or tablename = 'kw_migrations')) or (schemaname = 'kw__control' and tablename ~ '^(core__(backend|tenant|domain|placement|namespace)|kw_migrations)$') order by 1";

/** The roles with their attributes and the rights on the three databases, as the roles service leaves them. */
const catalog =
  "select (select string_agg(rolname || rolsuper || rolbypassrls || rolcanlogin, ',' order by rolname) from pg_roles where rolname like 'trail\\_%'), (select string_agg(datname || datdba || coalesce(datacl::text, ''), ',' order by datname) from pg_database where datname in ('trail_next', 'postgres', 'template1')), (select count(*) from pg_auth_members)";

/** The columns and indexes of the shadow's schemas, in one digest. */
const structure =
  "select md5((select string_agg(table_schema || table_name || column_name || data_type, ',' order by table_schema, table_name, column_name) from information_schema.columns where table_schema in ('trail', 'kw__control')) || (select string_agg(indexdef, ',' order by indexdef) from pg_indexes where schemaname in ('trail', 'kw__control')))";

/**
 * What a one-shot step may not change once the shadow holds data: a digest of every row of the
 * shadow's own tables (not of the bookkeeping of a started process: receipts, leases, rate buckets),
 * the layout of its schemas, and the roles. Read as the cluster's superuser, from the outside.
 */
export async function stateOf(server: PostgresServer, database: string) {
  const asSuperuser = async (sql: string, from = database) => {
    const answer = await psqlAs(
      server.containerId,
      'postgres',
      server.passwords.superuser,
      from,
      sql,
    );
    if (answer.code !== 0) throw new Error(`The state could not be read: ${answer.printed}`);
    return answer.printed.trim();
  };
  const names = (await asSuperuser(tables)).split('\n').filter((name) => name !== '');
  const digests = names.map(
    (name) =>
      `select '${name}', md5(coalesce(string_agg(t::text, ',' order by t::text), '')) from ${name} t`,
  );
  return {
    tables: names.length,
    rows: await asSuperuser(digests.join(' union all ')),
    structure: await asSuperuser(structure),
    roles: await asSuperuser(catalog, 'postgres'),
  };
}
