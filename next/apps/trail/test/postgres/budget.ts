import { psql } from './psql.ts';

/**
 * The connection budget of the lane's one shared server: the one place that says how many connections
 * the lane may hold at once, and the server's limit follows from it. A shortage (PostgreSQL error 53300) is
 * then impossible unless the facts below change, and `budget.postgres.test.ts` fails when they do.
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
 *
 * What one database of the lane holds at most: the app, an ops program of its own beside it, and a third that
 * has just ended and whose sessions the server is still closing: 3 x 32 = 96, which the server itself holds the
 * database to (`connection limit`, set at its creation, so a fourth process fails at once and every time).
 * What one test file holds at most: two databases (the one in use and the one whose sessions are still
 * closing), 2 x 96 = 192. The lane runs at most as many files at once as the run has workers (four, set in
 * vitest.limits.ts), so
 *   4 x 192 = 768
 * for the application roles; the server's limit adds what its own superuser holds and keeps back: the three
 * connections `superuser_reserved_connections` keeps free, and up to two `psql` sessions of the tests of each
 * worker: 3 + 4 x 2 = 11. The server's limit for four workers is 768 + 11 = 779, whatever the speed of the machine.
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

/** Makes a database of the lane, owned by the owner role and held to the connections of its budget. */
export const createDatabase = (containerId: string, name: string) =>
  psql(containerId, `create database ${name} owner trail_owner connection limit ${databaseLimit}`);

/** Holds a database that the roles service made to the same budget. */
export const limitDatabase = (containerId: string, name: string) =>
  psql(containerId, `alter database ${name} connection limit ${databaseLimit}`);
