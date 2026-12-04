import pg from 'pg';

/**
 * The one connection of the export: the standard variables of the environment (PGHOST, PGPORT,
 * PGUSER, PGPASSWORD, PGDATABASE) name the server unless `target` does, and the session is
 * read-only from its start.
 */
export const exportClient = (target: pg.ClientConfig = {}) =>
  new pg.Client({
    options: '-c default_transaction_read_only=on',
    ...Object.fromEntries([['application_name', 'trail-export']]),
    ...target,
  });
