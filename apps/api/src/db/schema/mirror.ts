import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  smallint,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamptz } from "../columns/timestamptz";

/** What the mirror's outbox carries (docs/operations.md, "The mirror"). */
export const mirrorKinds = ["ingest", "delete_range", "delete_device", "erase_person"] as const;
export type MirrorKind = (typeof mirrorKinds)[number];

/**
 * The mirror's queue: one row per change to send to the shadow. No foreign
 * key, so no delete of a device or an account ever waits on it. `payload` is
 * `text`, never `jsonb`, which refuses U+0000; it is set to null once the row
 * is delivered or set aside. `last_error` holds a code, never a message.
 */
export const mirrorOutbox = pgTable(
  "mirror_outbox",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    /** The queue order, assigned by the database: `uuidv7()` is ordered only within one connection. */
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    kind: text("kind", { enum: mirrorKinds }).notNull(),
    personId: uuid("person_id").notNull(),
    deviceId: uuid("device_id"),
    protocol: text("protocol"),
    payload: text("payload"),
    payloadBytes: integer("payload_bytes").notNull().default(0),
    receivedAt: timestamptz("received_at"),
    productionLogId: bigint("production_log_id", { mode: "number" }),
    answerSha256: text("answer_sha256"),
    rangeFrom: timestamptz("range_from"),
    rangeTo: timestamptz("range_to"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    refusals: integer("refusals").notNull().default(0),
    nextAttemptAt: timestamptz("next_attempt_at"),
    lastError: text("last_error"),
    deliveredAt: timestamptz("delivered_at"),
    setAsideAt: timestamptz("set_aside_at"),
    peerOutcome: text("peer_outcome"),
    peerAnswerSha256: text("peer_answer_sha256"),
  },
  (table) => [
    // The queue: what is neither delivered nor set aside, oldest first.
    index("mirror_outbox_pending_idx")
      .on(table.seq)
      .where(sql`${table.deliveredAt} IS NULL AND ${table.setAsideAt} IS NULL`),
    check(
      "mirror_outbox_kind_check",
      sql`${table.kind} IN ('ingest', 'delete_range', 'delete_device', 'erase_person')`,
    ),
  ],
);

/** The switch and a counter: one row (the migration inserts it), off until `trail mirror on`. */
export const mirrorState = pgTable(
  "mirror_state",
  {
    id: smallint("id").primaryKey().default(1),
    enabled: boolean("enabled").notNull().default(false),
    changedAt: timestamptz("changed_at").notNull().defaultNow(),
    /** Outbox writes that failed since the last `on`: the shadow missed these changes and must be seeded anew. */
    failedWrites: bigint("failed_writes", { mode: "number" }).notNull().default(0),
    /** When the first of them failed. */
    failedSince: timestamptz("failed_since"),
    /** Last time the app saw the switch on: a start long after it means a period on code that did not queue. */
    heartbeatAt: timestamptz("heartbeat_at"),
  },
  (table) => [check("mirror_state_single_row", sql`${table.id} = 1`)],
);

export const mirrorEvents = [
  "failing",
  "recovered",
  "dropped",
  "set_aside",
  "write_failed",
] as const;
export type MirrorEvent = (typeof mirrorEvents)[number];

/** The gaps of the mirror, as counts only: first failure, first success after it, rows dropped (90 days). */
export const mirrorLog = pgTable("mirror_log", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  at: timestamptz("at").notNull().defaultNow(),
  event: text("event", { enum: mirrorEvents }).notNull(),
  count: integer("count").notNull().default(1),
});
