import { psql } from './psql.ts';

/**
 * The connection budget of the lane's one shared server: the one place that says how many connections
 * the lane may hold at once, and the server's limit follows from it. A shortage (PostgreSQL error 53300) is
 * then impossible unless the facts below change; `budget.postgres.test.ts` fails when some of them do, and
 * the comment on each factor says whether it is guarded.
 *
 * What one process holds at most (a process is one keelwerk runtime: the app in a test, an in-process ops
 * program, or an ops program started by the lane). keelwerk opens a pool per placement, none of them smaller or
 * larger because the deployment names no `pool`, so each is `pg`'s default of 10 (adapter-postgres
 * create-postgres-pool.js, connections/); beside each pool the adapter holds three `LISTEN` sessions (the change
 * feed's events and jobs, and broadcast) and two notifiers (the feed's and broadcast's, postgres-change-feed.js,
 * broadcast/create-postgres-broadcast.js); the schema operations of a start hold up to two owner sessions per
 * adapter, only while they run (@keelwerk/data pg-schema-connection.js: one for the work, one for the lock).
 * The deployment has one control placement and one data placement, so two adapters. At most
 *   2 adapters x (10 pool + 3 listeners + 2 notifiers) + 2 schema sessions = 32 connections a process.
 * (Guarded: the adapters and the absence of a `pool` setting. Pools open connections as they are needed, so
 * this is a ceiling that load decides how closely a process comes to, never a count that is always reached.)
 *
 * What one database of the lane holds at most: the app, an ops program of its own beside it, and a third that
 * has just ended and whose sessions the server is still closing (the adapter's close can return before its pool
 * has ended): 3 x 32 = 96. The server itself holds the database to it (`connection limit`, set at its creation,
 * guarded), so no database can take more than 96 from the server, however many processes run in it; a process
 * beyond the budget would fail with 53300 inside its own database, never by taking connections from another.
 * The tests' own sessions of a non-superuser role (`psqlAs`, e.g. `trail_app` on `trail_next`) count in the
 * database, and fit in the slack of the third process; a session of the superuser is exempt from the database's
 * limit and is counted at the server, below.
 *
 * What one test file holds at most: two databases (the one in use and the one whose sessions are still
 * closing), 2 x 96 = 192. NOT guarded: that a file keeps at most two databases alive, and that a database has at
 * most the three processes above, are kept by the tests themselves (each test stops what it starts, and a file
 * ends what it made before it makes another; commit 8cb6ab8 closed a place where one did not). A file that
 * leaves a third database's processes running would break the server-level sum and no check would say so.
 *
 * The lane runs at most as many files at once as the run has workers (`project.config.maxWorkers`, set in
 * vitest.limits.ts; the code takes the number from the run). So per worker: 192 for the application roles, and
 * what the server's own superuser holds and keeps back: 2 `psql` sessions of the tests, and once for the server
 * the 3 connections of `superuser_reserved_connections`. The server's limit for w workers is
 *   w x (192 + 2) + 3
 * (for example 4 workers: 4 x 194 + 3 = 779), whatever the speed of the machine.
 */
const poolMax = 10;
const adapters = 2;
const sessionsBesidePool = 5;
const schemaSessions = 2;
const processConnections = adapters * (poolMax + sessionsBesidePool) + schemaSessions;
const processesPerDatabase = 3;
const databasesPerFile = 2;
const superuserSessionsPerWorker = 2;
const superuserReserved = 3;

/** What the server holds a database of the lane to (see above). */
export const databaseLimit = processesPerDatabase * processConnections;

/** The server's `max_connections` for a run with this many workers: the arithmetic above. */
export const maxConnections = (workers: number) =>
  workers * databasesPerFile * databaseLimit +
  superuserReserved +
  workers * superuserSessionsPerWorker;

/** The facts of the deployment the arithmetic stands on: its adapters (the control and each placement) and that none names a pool. */
export const adaptersOfTheDeployment = adapters;

/**
 * The `datconnlimit` the server sets on a database partway through its DROP (PostgreSQL's
 * DATCONNLIMIT_INVALID_DB, pg_database.h: "A database is set to invalid partway through being dropped").
 * Such a database is on its way out and is not one the budget holds; every other state of a database
 * keeps its limit, because CREATE DATABASE writes the limit in the same statement that makes the row.
 */
export const droppingDatabaseLimit = -2;

/** Makes a database of the lane, owned by the owner role and held to the connections of its budget. */
export const createDatabase = (containerId: string, name: string) =>
  psql(containerId, `create database ${name} owner trail_owner connection limit ${databaseLimit}`);

/** Holds a database that the roles service made to the same budget. */
export const limitDatabase = (containerId: string, name: string) =>
  psql(containerId, `alter database ${name} connection limit ${databaseLimit}`);
