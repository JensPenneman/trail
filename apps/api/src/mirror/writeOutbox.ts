import { eq, sql } from "drizzle-orm";
import type { Transaction } from "../db/database";
import { type MirrorKind, mirrorOutbox } from "../db/schema/mirror";
import type { Mirror } from "./mirror";
import { sha256 } from "./signing";

/** About the largest upload (the Overland route's body limit is 5 MB); anything bigger is not queued. */
const maxPayloadBytes = 6 * 1024 * 1024;

export interface OutboxEntry {
  kind: MirrorKind;
  personId: string;
  deviceId?: string;
  protocol?: "overland";
  /** The upload as the reader read it, as JSON text. */
  payload?: string;
  receivedAt?: Date;
  productionLogId?: number;
  /** The exact answer text the phone gets; only its SHA-256 is kept. */
  answer?: () => string;
  rangeFrom?: Date;
  rangeTo?: Date;
}

const codeOf = (error: unknown): string => {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ("code" in e && typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) return e.code;
  }
  return "unknown";
};

/**
 * Queues one change for the mirror as the LAST statement of the caller's
 * transaction, which must still commit whatever happens here: in a savepoint,
 * under a 5-second statement limit, every error caught and only counted. A
 * device or account delete removes, in the same statement, every row that
 * holds the device's or person's ids (delivered or not), whatever its kind.
 * Does nothing unless the mirror is live: the one place that asks.
 */
export async function writeOutbox(
  tx: Transaction,
  mirror: Mirror | null | undefined,
  entry: OutboxEntry,
): Promise<void> {
  if (mirror === null || mirror === undefined || !mirror.live) return;
  try {
    const bytes = Buffer.byteLength(entry.payload ?? "");
    if (bytes > maxPayloadBytes) throw new Error("payload too large");
    await tx.transaction(async (savepoint) => {
      await savepoint.execute(sql`SET LOCAL statement_timeout = '5s'`);
      const { answer, ...columns } = entry;
      const row = {
        ...columns,
        payloadBytes: bytes,
        ...(answer === undefined ? {} : { answerSha256: sha256(answer()) }),
      };
      const subject =
        entry.kind === "delete_device" && entry.deviceId !== undefined
          ? eq(mirrorOutbox.deviceId, entry.deviceId)
          : entry.kind === "erase_person"
            ? eq(mirrorOutbox.personId, entry.personId)
            : undefined;
      if (subject === undefined) await savepoint.insert(mirrorOutbox).values(row);
      else {
        // One statement, so the 5 s limit covers the removal and the insert together.
        const removed = savepoint
          .$with("removed")
          .as(savepoint.delete(mirrorOutbox).where(subject).returning({ id: mirrorOutbox.id }));
        await savepoint.with(removed).insert(mirrorOutbox).values(row);
      }
      // The commit and whatever follows keep the pool's limit, not this one.
      await savepoint.execute(sql`RESET statement_timeout`);
    });
  } catch (error) {
    mirror.noteFailure(codeOf(error));
  }
}
