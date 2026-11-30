import { randomBytes, randomUUID } from "node:crypto";
import type { LookupFunction } from "node:net";
import { asc, sql } from "drizzle-orm";
import { createPool } from "../../src/db/createPool";
import { createDatabase, type Database } from "../../src/db/database";
import { mirrorLog, mirrorOutbox, mirrorState } from "../../src/db/schema/mirror";
import { createLogger } from "../../src/logging/createLogger";
import { createForwarder, type Forwarder } from "../../src/mirror/forwarder";
import { Mirror } from "../../src/mirror/mirror";
import { lookupWithin } from "./fakePeer";
import { testDatabaseUrl } from "./testEnvironment";

/** A stand-in key, made here for the test and never a real one. */
export const key = randomBytes(32);

export interface Harness {
  db: Database;
  /** What the app logged (pino JSON lines). */
  lines: string[];
  /** The test's clock: the forwarder reads it for backoff, and the test moves it by hand. */
  clock: { now: Date };
  /** Fires the exchange's time limit by hand. */
  handTimeout: () => void;
  mirror: Mirror;
  forwarder: Forwarder;
  setSwitch(enabled: boolean): Promise<void>;
  queue(row?: Partial<typeof mirrorOutbox.$inferInsert>): Promise<string>;
  rows(): Promise<(typeof mirrorOutbox.$inferSelect)[]>;
  events(): Promise<{ event: string; count: number }[]>;
  close(): Promise<void>;
}

/** A forwarder against a peer on 127.0.0.1:`port`, which it may reach (as if it were on its own network). */
export async function startHarness(
  port: number,
  options: { lookup?: LookupFunction } = {},
): Promise<Harness> {
  const lines: string[] = [];
  const logger = createLogger({
    level: "debug",
    destination: { write: (l: string) => lines.push(l) },
  });
  const pool = createPool(testDatabaseUrl, logger, { statementTimeoutMs: 30_000, max: 3 });
  const db = createDatabase(pool);
  await db.execute(sql`TRUNCATE mirror_outbox, mirror_log`);
  await db.update(mirrorState).set({ enabled: false, failedWrites: 0 });
  const clock = { now: new Date("2026-12-01T10:00:00Z") };
  let timeout = new AbortController();
  const mirror = new Mirror(
    { target: new URL(`http://peer:${port}`), key, keyId: "k1" },
    logger,
    db,
  );
  const forwarder = createForwarder({
    db,
    mirror,
    logger,
    lookup: options.lookup ?? lookupWithin("127.0.0.1", "127.0.0.1/8"),
    now: () => clock.now,
    pause: async () => {},
    exchangeSignal: (shutdown) => AbortSignal.any([shutdown, timeout.signal]),
  });
  return {
    db,
    lines,
    clock,
    handTimeout: () => {
      timeout.abort();
      timeout = new AbortController();
    },
    mirror,
    forwarder,
    setSwitch: async (enabled) => {
      await db.update(mirrorState).set({ enabled });
    },
    queue: async (row = {}) => {
      const [inserted] = await db
        .insert(mirrorOutbox)
        .values({
          kind: "ingest",
          personId: randomUUID(),
          deviceId: randomUUID(),
          protocol: "overland",
          payload: '{"locations":[]}',
          payloadBytes: 16,
          receivedAt: new Date("2026-12-01T09:00:00Z"),
          productionLogId: 1,
          answerSha256: "00".repeat(32),
          ...row,
        })
        .returning({ id: mirrorOutbox.id });
      return inserted?.id ?? "";
    },
    rows: () => db.select().from(mirrorOutbox).orderBy(asc(mirrorOutbox.seq)),
    events: async () =>
      (await db.select().from(mirrorLog).orderBy(asc(mirrorLog.id))).map(({ event, count }) => ({
        event,
        count,
      })),
    close: async () => {
      await forwarder.stop();
      await pool.end();
    },
  };
}
