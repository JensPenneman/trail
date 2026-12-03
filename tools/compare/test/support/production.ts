import { randomBytes } from "node:crypto";
import { inject } from "vitest";
import { createPool } from "../../../../apps/api/src/db/createPool";
import { createDatabase } from "../../../../apps/api/src/db/database";
import { mirrorState } from "../../../../apps/api/src/db/schema/mirror";
import { users } from "../../../../apps/api/src/db/schema/users";
import { createDevice } from "../../../../apps/api/src/devices/createDevice";
import { ingestUpload } from "../../../../apps/api/src/ingest/ingestUpload";
import { createLogger } from "../../../../apps/api/src/logging/createLogger";
import { Mirror } from "../../../../apps/api/src/mirror/mirror";
import { writeOutbox } from "../../../../apps/api/src/mirror/writeOutbox";
import { prepareBatch } from "../../../../apps/api/src/overland/prepareBatch";
import { owner } from "./server";

/** A payload that production's outbox refuses (above 6 MiB): the upload commits, its queue row does not. */
const tooLarge = "x".repeat(6 * 1024 * 1024 + 1);

export type Queueing = "queued" | "unqueued" | "refused";

/**
 * Production's own code on the run's server, emptied: people, devices and uploads written by createDevice,
 * ingestUpload and writeOutbox with the mirror live. An upload is queued, written while the switch is unread
 * (the router passes no mirror then), or written with an outbox write that fails.
 */
export async function openProduction() {
  await owner(
    "TRUNCATE users, mirror_outbox, mirror_log RESTART IDENTITY CASCADE; UPDATE mirror_state SET enabled = false, failed_writes = 0, failed_since = NULL, heartbeat_at = NULL",
  );
  const logger = createLogger({ level: "silent" });
  const pool = createPool(inject("server").url, logger, { statementTimeoutMs: 0, max: 2 });
  const db = createDatabase(pool);
  const mirror = new Mirror(
    { target: new URL("http://peer:8080"), key: randomBytes(32), keyId: "k1" },
    logger,
    db,
  );
  await db.update(mirrorState).set({ enabled: true, changedAt: new Date("2025-02-28T12:00:00Z") });
  await mirror.refresh();
  const person = async (name: string, timezone = "Europe/Brussels") => {
    const [row] = await db
      .insert(users)
      .values({
        email: `${name}@example.test`,
        displayName: name,
        webauthnUserId: randomBytes(32),
        timezone,
      })
      .returning({ id: users.id });
    if (row === undefined) throw new Error("no person");
    return row.id;
  };
  return {
    db,
    mirror,
    person,
    device: async (userId: string, name: string, source: "overland" | "owntracks" = "overland") =>
      (await createDevice(db, { userId, name, source })).id,
    /**
     * One upload as the router would pass it. Its time of receipt is the server's clock unless given: the
     * positions' own `received_at` is the server's `now()`, and the server (in a VM) runs a clock of its own,
     * which differs from this process's by more than the pause between two uploads.
     */
    upload: async (
      deviceId: string,
      userId: string,
      body: object,
      queueing: Queueing = "queued",
      given?: Date,
    ) => {
      // cut down to the millisecond a Date holds, never rounded up
      const clock = async () =>
        Number(
          (
            await pool.query<{ ms: string }>(
              "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000) AS ms",
            )
          ).rows[0]?.ms,
        );
      const receivedAt = given ?? new Date(await clock());
      const payload = queueing === "refused" ? tooLarge : JSON.stringify(body);
      await ingestUpload(
        db,
        { id: deviceId, name: "d", app: "overland", userId, ownerName: "n", timezone: "UTC" },
        {
          batch: prepareBatch(body as never, receivedAt),
          singles: () => [],
          receivedAt,
          started: performance.now(),
          userAgent: null,
          deliversSettings: true,
          ...(queueing === "unqueued"
            ? {}
            : { mirror: { gate: mirror, payload, answer: () => '{"result":"ok"}' } }),
        },
      );
      // the next upload begins after this one's answer: the server's clock passes this one's time of receipt first
      if (given === undefined) {
        let now = await clock();
        while (now <= receivedAt.getTime()) now = await clock();
      }
    },
    outbox: (entry: Parameters<typeof writeOutbox>[2]) =>
      db.transaction((tx) => writeOutbox(tx, mirror, entry)),
    close: () => pool.end(),
  };
}
