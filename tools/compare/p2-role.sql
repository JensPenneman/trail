-- P2, the comparer's read-only role on production's database: create, check and drop.
-- Run by the owner (the cluster's superuser), the whole script in one transaction:
--   psql -1 -v ON_ERROR_STOP=1 -v mode=<create|check|drop> -v role=<name> -v db=<database> \
--     -v verifier=<SCRAM verifier from p2-secret.ts> -v transaction_timeout=<time> -v temp_file_limit=<size> -f -
-- create makes the role and ends in the check: the transaction commits only when the check finds
-- nothing. check prints one line per finding and fails when there is one. drop is the way back.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
\set QUIET on
\pset format unaligned
\pset tuples_only on
\set valid_until '2027-03-01 00:00:00+00'
SELECT :'mode' = 'create' AS is_create, :'mode' = 'drop' AS is_drop,
  :'mode' IN ('create', 'check') AS is_check \gset
\if :is_drop
ALTER ROLE :"role" NOLOGIN;
SELECT count(pg_terminate_backend(pid)) AS ended FROM pg_stat_activity WHERE usename = :'role' \gset
DROP OWNED BY :"role";
DROP ROLE :"role";
GRANT TEMP ON DATABASE :"db" TO PUBLIC;
GRANT CONNECT ON DATABASE template1 TO PUBLIC;
GRANT CONNECT ON DATABASE postgres TO PUBLIC;
\elif :is_check
\else
DO $$ BEGIN RAISE EXCEPTION 'unknown mode'; END $$;
\endif

\if :is_check
-- What the role may do: the column list is the only grant. Every setting is "name=value", as the
-- catalog keeps it.
CREATE TEMP TABLE expected (tbl text, col text) ON COMMIT DROP;
INSERT INTO expected SELECT tbl, unnest(string_to_array(cols, ' ')) FROM (VALUES
  ('users', 'id timezone'),
  ('devices', 'id user_id source pending_settings created_at updated_at'),
  ('locations', 'device_id recorded_at lat lon altitude speed course horizontal_accuracy vertical_accuracy speed_accuracy course_accuracy motion battery_level battery_state wifi extra received_at'),
  ('visits', 'device_id recorded_at arrived_at departed_at lat lon horizontal_accuracy extra'),
  ('trips', 'device_id started_at ended_at mode distance_m duration_s steps stopped_automatically start_location end_location extra'),
  ('device_events', 'device_id recorded_at action lat lon extra'),
  ('ingest_rejects', 'device_id received_at reason record'),
  ('ingest_log', 'id device_id received_at records locations duplicates visits trips events rejected'),
  ('mirror_outbox', 'id seq kind person_id device_id production_log_id answer_sha256 created_at refusals delivered_at set_aside_at peer_outcome peer_answer_sha256 payload_bytes'),
  ('mirror_state', 'enabled changed_at heartbeat_at failed_writes'),
  ('mirror_log', 'at event count')
) AS list(tbl, cols);
CREATE TEMP TABLE settings (setting text) ON COMMIT DROP;
INSERT INTO settings VALUES
  ('default_transaction_read_only=on'), ('statement_timeout=5min'),
  ('idle_in_transaction_session_timeout=1min'), ('idle_session_timeout=10min'),
  ('TimeZone=UTC'), ('transaction_timeout=' || :'transaction_timeout'),
  ('temp_file_limit=' || :'temp_file_limit');
CREATE TEMP TABLE findings (finding text) ON COMMIT DROP;
-- The two limits the note caps: a time of 30 minutes and a spill of 4 GB at most, never off.
INSERT INTO findings
  SELECT l.name || ' must be above 0 and at most ' || l.cap || ' ' || l.base || ': ' || l.raw
  FROM (VALUES ('transaction_timeout', :'transaction_timeout', 'ms', 1800000),
    ('temp_file_limit', :'temp_file_limit', 'kB', 4194304)) AS l(name, raw, base, cap)
  LEFT JOIN LATERAL (SELECT regexp_match(l.raw, '^(-?[0-9]+) ?([A-Za-z]*)$') AS m) AS parsed ON true
  LEFT JOIN LATERAL (SELECT parsed.m[1]::numeric * CASE coalesce(nullif(parsed.m[2], ''), l.base)
    WHEN 'ms' THEN 1 WHEN 's' THEN 1000 WHEN 'min' THEN 60000 WHEN 'h' THEN 3600000
    WHEN 'kB' THEN 1 WHEN 'MB' THEN 1024 WHEN 'GB' THEN 1048576 END AS amount) AS converted ON true
  WHERE converted.amount IS NULL OR converted.amount <= 0 OR converted.amount > l.cap;

\if :is_create
CREATE ROLE :"role" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT
  CONNECTION LIMIT 2 VALID UNTIL :'valid_until' PASSWORD :'verifier';
SELECT format('ALTER ROLE %I SET %s TO %L', :'role', split_part(setting, '=', 1),
  split_part(setting, '=', 2)) FROM settings \gexec
GRANT CONNECT ON DATABASE :"db" TO :"role";
GRANT USAGE ON SCHEMA public TO :"role";
REVOKE TEMP ON DATABASE :"db" FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
SELECT format('GRANT SELECT (%s) ON %I TO %I', string_agg(quote_ident(col), ', '), tbl, :'role')
  FROM expected GROUP BY tbl \gexec
\endif

-- The check, from the catalog.
SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role') AS role_exists \gset
\if :role_exists
SELECT oid AS role_oid FROM pg_roles WHERE rolname = :'role' \gset
INSERT INTO findings SELECT 'role attributes differ' WHERE NOT EXISTS (SELECT 1 FROM pg_roles
  WHERE oid = :role_oid AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
  AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit AND rolconnlimit = 2
  AND rolvaliduntil = :'valid_until');
WITH actual AS (SELECT unnest(setconfig) AS setting FROM pg_db_role_setting
  WHERE setrole = :role_oid AND setdatabase = 0)
INSERT INTO findings
  SELECT 'setting missing: ' || setting FROM (SELECT setting FROM settings EXCEPT SELECT setting FROM actual) AS m(setting)
  UNION ALL
  SELECT 'setting extra: ' || setting FROM (SELECT setting FROM actual EXCEPT SELECT setting FROM settings) AS e(setting);
INSERT INTO findings
  SELECT 'setting in database ' || coalesce(d.datname, r.setdatabase::text) || ': ' || s.setting
  FROM pg_db_role_setting r LEFT JOIN pg_database d ON d.oid = r.setdatabase
  CROSS JOIN LATERAL unnest(r.setconfig) AS s(setting)
  WHERE r.setrole = :role_oid AND r.setdatabase <> 0;
-- Every right the role holds on an object, whatever it is: the listed tables, schema public and
-- the database are the only objects it may hold any on (a sequence, a schema, a function ...).
INSERT INTO findings
  SELECT DISTINCT 'privilege outside the list: ' || pg_describe_object(classid, objid, 0)
  FROM pg_shdepend
  WHERE refclassid = 'pg_authid'::regclass AND refobjid = :role_oid AND deptype = 'a'
  AND dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
  AND NOT (classid = 'pg_class'::regclass AND objid IN (SELECT c.oid FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname IN (SELECT tbl FROM expected)))
  AND NOT (classid = 'pg_namespace'::regclass AND objid = 'public'::regnamespace)
  AND NOT (classid = 'pg_database'::regclass AND objid = (SELECT oid FROM pg_database WHERE datname = :'db'));
CREATE TEMP TABLE granted (tbl text, col text) ON COMMIT DROP;
INSERT INTO granted SELECT c.relname, a.attname FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
  AND has_column_privilege(:role_oid, c.oid, a.attnum, 'SELECT');
INSERT INTO findings
  SELECT 'select missing: ' || tbl || '.' || col FROM (SELECT * FROM expected EXCEPT SELECT * FROM granted) AS m
  UNION ALL
  SELECT 'select extra: ' || tbl || '.' || col FROM (SELECT * FROM granted EXCEPT SELECT * FROM expected) AS e;
INSERT INTO findings
  SELECT p || ' on ' || c.relname || '.' || a.attname FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) AS p
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
  AND has_column_privilege(:role_oid, c.oid, a.attnum, p)
  UNION ALL
  SELECT p || ' on ' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN unnest(ARRAY['DELETE', 'TRUNCATE', 'TRIGGER', 'MAINTAIN']) AS p
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND has_table_privilege(:role_oid, c.oid, p);
INSERT INTO findings
  SELECT 'cannot connect to ' || :'db' WHERE NOT has_database_privilege(:role_oid, :'db', 'CONNECT')
  UNION ALL SELECT 'can make temporary tables in ' || :'db' WHERE has_database_privilege(:role_oid, :'db', 'TEMP')
  UNION ALL SELECT 'can create in ' || :'db' WHERE has_database_privilege(:role_oid, :'db', 'CREATE')
  UNION ALL SELECT 'no usage of schema public' WHERE NOT has_schema_privilege(:role_oid, 'public', 'USAGE')
  UNION ALL SELECT 'can create in schema public' WHERE has_schema_privilege(:role_oid, 'public', 'CREATE')
  UNION ALL SELECT 'can connect to ' || datname FROM pg_database
    WHERE datallowconn AND datname <> :'db' AND has_database_privilege(:role_oid, oid, 'CONNECT')
  UNION ALL SELECT 'has a role membership' FROM pg_auth_members WHERE member = :role_oid OR roleid = :role_oid;
-- A temporary table, tried as the role in a subtransaction that is always rolled back; this
-- transaction is read-write, so only the missing right can refuse it, with 42501.
SET LOCAL ROLE :"role";
DO $$
BEGIN
  BEGIN
    CREATE TEMP TABLE compare_probe (x int);
    RAISE EXCEPTION 'made' USING ERRCODE = 'PX001';
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('compare.probe', SQLSTATE, true);
  END;
END $$;
RESET ROLE;
INSERT INTO findings SELECT 'temporary table not refused with 42501: ' || current_setting('compare.probe')
  WHERE current_setting('compare.probe') <> '42501';
\else
INSERT INTO findings VALUES ('role missing');
\endif
SELECT finding FROM findings ORDER BY finding;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM findings) THEN RAISE EXCEPTION 'check failed'; END IF; END $$;
\endif
