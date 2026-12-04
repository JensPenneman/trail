import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { readStream } from "../judge-forms.ts";
import { of } from "./support/compare";
import { openProduction } from "./support/production";
import { createRole } from "./support/role";
import { compareLines, owner } from "./support/server";
import { shadowHead } from "./support/stream";
import { feature } from "./support/uploads";

let role: Awaited<ReturnType<typeof createRole>>;
let production: Awaited<ReturnType<typeof openProduction>>;
beforeAll(async () => {
  role = await createRole();
});
afterAll(async () => role.drop());
beforeEach(async () => {
  production = await openProduction();
});
afterEach(async () => production.close());

it("prints only the lines of the report stream's forms, every kind of them, as the judge reads them", async () => {
  const person = await production.person("forms");
  const device = await production.device(person, "forms");
  const gone = await production.device(person, "gone");
  const body = (timestamp: string) => ({ locations: [feature({ timestamp })] });
  await production.upload(device, person, body("2025-03-01T08:00:00Z"));
  await production.upload(device, person, body("2025-03-02T08:00:00Z"), "refused");
  await production.upload(device, person, body("2025-03-03T08:00:00Z"));
  await production.upload(device, person, body("2025-03-04T08:00:00Z"));
  await production.outbox({ kind: "delete_device", personId: person, deviceId: gone });
  await production.outbox({ kind: "erase_person", personId: await production.person("erased") });
  await owner(`DELETE FROM devices WHERE id = '${gone}'`);
  await owner("UPDATE mirror_outbox SET set_aside_at = now(), refusals = 10 WHERE seq = 1");
  await owner(
    "UPDATE mirror_outbox SET delivered_at = now(), peer_outcome = 'applied' WHERE seq = 3",
  );
  await owner("DELETE FROM mirror_outbox WHERE seq = 2");
  const lines = await compareLines({ since: "2999-01-01T00:00:00.000Z", alldays: "on" });
  const kinds = new Set(lines.map((line) => line["line"]));
  expect(kinds).toEqual(
    new Set([
      "p.head",
      "p.device",
      "p.pending",
      "p.erasure",
      "p.day",
      "p.ingest",
      "p.gap",
      "p.lost",
      "p.end",
    ]),
  );
  expect(lines[0]?.["line"]).toBe("p.head");
  expect(lines.at(-1)?.["line"]).toBe("p.end");
  const days = of(lines, "p.day");
  const theirs = [
    { line: "s.head", ...shadowHead() },
    { line: "s.devices", devices: [] },
    ...days.map((day) => ({
      line: "s.day",
      tag: day["tag"],
      day: day["day"],
      state: "live",
      ahead: false,
      positions: day["positions"],
      visits: day["visits"],
      trips: day["trips"],
      events: day["events"],
    })),
    { line: "s.end", counts: { day: days.length, log: 0 } },
  ];
  const text = `${[...lines, ...theirs].map((line) => JSON.stringify(line)).join("\n")}\n`;
  // the refused upload's log row, and that of the upload whose queue row was removed
  expect(readStream(text)).toMatchObject({
    lost: [expect.objectContaining({ logId: 2 }), expect.objectContaining({ logId: 3 })],
    gaps: [{ from: 2, to: 2 }],
  });
});
