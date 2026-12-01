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
import { feature, uploads } from "./uploads";

/** A text that only an outbox row's payload holds: no export may carry it. */
export const payloadCanary = "CANARY-PAYLOAD-4c1f";

export interface World {
  people: { a: string; b: string };
  devices: { d1: string; d2: string; d3: string };
}

/**
 * Made-up people, devices and uploads, written by production's own code (createDevice,
 * ingestUpload with a live mirror, writeOutbox) into the emptied database.
 */
export async function buildWorld(): Promise<World> {
  await owner(
    "TRUNCATE users, mirror_outbox, mirror_log RESTART IDENTITY CASCADE; UPDATE mirror_state SET enabled = false, failed_writes = 0",
  );
  const logger = createLogger({ level: "silent" });
  const pool = createPool(inject("server").url, logger, { statementTimeoutMs: 0, max: 2 });
  try {
    const db = createDatabase(pool);
    const mirror = new Mirror(
      { target: new URL("http://peer:8080"), key: randomBytes(32), keyId: "k1" },
      logger,
      db,
    );
    await db
      .update(mirrorState)
      .set({ enabled: true, changedAt: new Date("2025-02-28T12:00:00Z") });
    await mirror.refresh();
    const person = async (name: string, timezone: string) => {
      const email = `${name}@example.test`;
      const [row] = await db
        .insert(users)
        .values({ email, displayName: name, webauthnUserId: randomBytes(32), timezone })
        .returning({ id: users.id });
      if (row === undefined) throw new Error("no person");
      return row.id;
    };
    const a = await person("a", "Europe/Brussels");
    const b = await person("b", "Asia/Tokyo");
    const device = async (userId: string, name: string, source: "overland" | "owntracks") =>
      (await createDevice(db, { userId, name, source })).id;
    const devices = {
      d1: await device(a, "d1", "overland"),
      d2: await device(a, "d2", "overland"),
      d3: await device(b, "d3", "owntracks"),
    };
    const upload = async (deviceId: string, userId: string, body: object, received: string) => {
      const receivedAt = new Date(received);
      const ingestDevice = {
        id: deviceId,
        name: "d",
        app: "overland" as const,
        userId,
        ownerName: "n",
        timezone: "UTC",
      };
      await ingestUpload(db, ingestDevice, {
        batch: prepareBatch(body as never, receivedAt),
        singles: () => [],
        receivedAt,
        started: performance.now(),
        userAgent: null,
        deliversSettings: true,
        mirror: { gate: mirror, payload: JSON.stringify(body), answer: () => '{"result":"ok"}' },
      });
    };
    await upload(devices.d1, a, uploads.first, "2025-03-01T09:00:00Z");
    await upload(devices.d1, a, uploads.second, "2025-03-01T11:00:00Z");
    await upload(
      devices.d2,
      a,
      { locations: [feature({ timestamp: "2025-03-01T08:00:00Z" })] },
      "2025-03-01T08:30:00Z",
    );
    const outbox = (entry: Parameters<typeof writeOutbox>[2]) =>
      db.transaction((tx) => writeOutbox(tx, mirror, entry));
    await outbox({
      kind: "delete_range",
      personId: a,
      deviceId: devices.d1,
      payload: payloadCanary,
      rangeFrom: new Date("2025-03-01T08:00:00Z"),
      rangeTo: new Date("2025-03-01T08:30:00Z"),
    });
    await outbox({ kind: "erase_person", personId: b });
    await outbox({ kind: "delete_device", personId: b, deviceId: devices.d3 });
    await owner(`UPDATE devices SET pending_settings = 'balanced' WHERE id = '${devices.d1}'`);
    return { people: { a, b }, devices };
  } finally {
    await pool.end();
  }
}
