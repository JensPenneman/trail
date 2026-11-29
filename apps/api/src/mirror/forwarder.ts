import type { LookupFunction } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { eq, sql } from "drizzle-orm";
import type { Logger } from "pino";
import type { Database } from "../db/database";
import { type MirrorEvent, mirrorLog, mirrorOutbox, mirrorState } from "../db/schema/mirror";
import type { Mirror } from "./mirror";
import { ownNetworkLookup } from "./ownNetworks";
import { ExchangeError, postToPeer } from "./postToPeer";
import { signedMessage, verifiedReceipt } from "./signing";

/** The peer's route for a message (docs/operations.md, "The mirror"). */
const applyPath = "/_mirror/v1/apply";
/** An ingest row the peer has refused this many times (verified) is set aside for good. */
const refusalsToSetAside = 10;
const maxBackoffMs = 5 * 60_000;

export interface ForwarderOptions {
  db: Database;
  mirror: Mirror;
  logger: Logger;
  lookup?: LookupFunction;
  now?: () => Date;
  /** Waits between two sends (at least 100 ms: at most 10 a second). */
  pause?: (ms: number) => Promise<void>;
  /** Ends one exchange: after 10 s by default, or when the app shuts down. */
  exchangeSignal?: (shutdown: AbortSignal) => AbortSignal;
}

export interface Forwarder {
  /** Sends what is queued, one row at a time, until nothing is due; a pass already running is joined. */
  drain(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * The forwarder: off every request path, strict first-in first-out, one
 * request at a time. It reads the switch before each send, holds no row and
 * no connection while it sends, and never throws a peer's failure: that is
 * counted and logged as a code, with the next try backed off from 1 s to 5 min.
 */
export function createForwarder(options: ForwarderOptions): Forwarder {
  const { db, mirror, logger } = options;
  const { key, keyId, target } = mirror.settings;
  const url = new URL(applyPath, target);
  const lookup = options.lookup ?? ownNetworkLookup();
  const now = options.now ?? (() => new Date());
  const shutdown = new AbortController();
  const pause =
    options.pause ?? ((ms) => sleep(ms, undefined, { signal: shutdown.signal }).catch(() => {}));
  const exchangeSignal =
    options.exchangeSignal ?? ((signal) => AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
  let running: Promise<void> | null = null;
  let failing = false;
  /** Rows sent since the first success after a failure, until the pass that logs it ends. */
  let replayed: number | null = null;

  const log = (event: MirrorEvent, count = 1) => db.insert(mirrorLog).values({ event, count });

  /** Sends the oldest pending row; false when nothing was due or the switch is off. */
  async function step(): Promise<boolean> {
    const [state] = await db.select({ enabled: mirrorState.enabled }).from(mirrorState);
    if (state?.enabled !== true) return false;
    // The head without its payload: a row that is backed off is never read in full.
    const [head] = await db
      .select({ id: mirrorOutbox.id, nextAttemptAt: mirrorOutbox.nextAttemptAt })
      .from(mirrorOutbox)
      .where(sql`${mirrorOutbox.deliveredAt} IS NULL AND ${mirrorOutbox.setAsideAt} IS NULL`)
      .orderBy(mirrorOutbox.seq)
      .limit(1);
    if (head === undefined || (head.nextAttemptAt !== null && head.nextAttemptAt > now()))
      return false;
    const [row] = await db.select().from(mirrorOutbox).where(eq(mirrorOutbox.id, head.id)).limit(1);
    if (row === undefined) return false;

    let code: string;
    try {
      const message = signedMessage(key, {
        keyId,
        sentAt: now().toISOString(),
        outboxId: row.id,
        kind: row.kind,
        personId: row.personId,
        deviceId: row.deviceId,
        protocol: row.protocol,
        payload: row.payload,
        receivedAt: row.receivedAt?.toISOString() ?? null,
        productionLogId: row.productionLogId,
        answerSha256: row.answerSha256,
        rangeFrom: row.rangeFrom?.toISOString() ?? null,
        rangeTo: row.rangeTo?.toISOString() ?? null,
      });
      const reply = await postToPeer({
        url,
        body: message.body,
        lookup,
        signal: exchangeSignal(shutdown.signal),
      });
      // Only a success status carries a receipt; anything else is a temporary failure.
      const succeeded = reply.status >= 200 && reply.status < 300;
      const receipt = succeeded ? verifiedReceipt(key, row.id, message.mac, reply.text) : null;
      if (
        receipt?.outcome === "applied" ||
        receipt?.outcome === "duplicate" ||
        receipt?.outcome === "seeded"
      ) {
        await delivered(row.id, receipt.outcome, receipt.answerSha256);
        return true;
      }
      code = receipt?.outcome ?? (succeeded ? "unverified" : "http");
    } catch (error) {
      if (shutdown.signal.aborted) return false;
      code = error instanceof ExchangeError ? error.code : "network";
    }
    await failed(row, code);
    return true;
  }

  async function delivered(id: string, outcome: string, answerSha256: string): Promise<void> {
    await db
      .update(mirrorOutbox)
      .set({
        deliveredAt: now(),
        peerOutcome: outcome,
        peerAnswerSha256: answerSha256,
        payload: null,
        payloadBytes: 0,
        nextAttemptAt: null,
        lastError: null,
      })
      .where(eq(mirrorOutbox.id, id));
    if (failing) {
      failing = false;
      replayed = 0;
      logger.info("mirror recovered");
    }
    if (replayed !== null) replayed += 1;
  }

  async function failed(row: typeof mirrorOutbox.$inferSelect, code: string): Promise<void> {
    const attempts = row.attempts + 1;
    const refusals = row.refusals + (code === "refused" ? 1 : 0);
    const setAside = row.kind === "ingest" && refusals >= refusalsToSetAside;
    await db
      .update(mirrorOutbox)
      .set({
        attempts,
        refusals,
        lastError: code,
        nextAttemptAt: new Date(
          now().getTime() + Math.min(1000 * 2 ** (attempts - 1), maxBackoffMs),
        ),
        ...(setAside ? { setAsideAt: now(), payload: null, payloadBytes: 0 } : {}),
      })
      .where(eq(mirrorOutbox.id, row.id));
    if (setAside) {
      logger.warn("mirror set a row aside");
      await log("set_aside");
    }
    if (!failing) {
      failing = true;
      replayed = null;
      logger.warn({ code }, "mirror failing");
      await log("failing");
    }
  }

  async function run(): Promise<void> {
    while (!shutdown.signal.aborted && (await step())) await pause(100);
    if (replayed !== null) {
      const rows = replayed;
      replayed = null;
      await log("recovered", rows);
    }
  }

  return {
    drain() {
      running ??= run().finally(() => {
        running = null;
      });
      return running;
    },
    async stop() {
      shutdown.abort();
      // A pass that failed is its caller's to report: stopping never fails the shutdown.
      await running?.catch(() => {});
    },
  };
}
