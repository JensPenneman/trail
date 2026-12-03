import { openProduction } from "./production";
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
  const production = await openProduction();
  try {
    const a = await production.person("a");
    const b = await production.person("b", "Asia/Tokyo");
    const devices = {
      d1: await production.device(a, "d1", "overland"),
      d2: await production.device(a, "d2", "overland"),
      d3: await production.device(b, "d3", "owntracks"),
    };
    const at = (received: string) => new Date(received);
    await production.upload(devices.d1, a, uploads.first, "queued", at("2025-03-01T09:00:00Z"));
    await production.upload(devices.d1, a, uploads.second, "queued", at("2025-03-01T11:00:00Z"));
    await production.upload(
      devices.d2,
      a,
      { locations: [feature({ timestamp: "2025-03-01T08:00:00Z" })] },
      "queued",
      at("2025-03-01T08:30:00Z"),
    );
    await production.outbox({
      kind: "delete_range",
      personId: a,
      deviceId: devices.d1,
      payload: payloadCanary,
      rangeFrom: new Date("2025-03-01T08:00:00Z"),
      rangeTo: new Date("2025-03-01T08:30:00Z"),
    });
    await production.outbox({ kind: "erase_person", personId: b });
    await production.outbox({ kind: "delete_device", personId: b, deviceId: devices.d3 });
    await owner(`UPDATE devices SET pending_settings = 'balanced' WHERE id = '${devices.d1}'`);
    return { people: { a, b }, devices };
  } finally {
    await production.close();
  }
}
