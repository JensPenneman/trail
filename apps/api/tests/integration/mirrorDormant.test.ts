import { randomBytes } from "node:crypto";
import { apiPaths } from "@trail/contracts/apiPaths";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/logging/createLogger";
import { type MirrorSettings, readMirrorSettings } from "../../src/mirror/mirrorSettings";
import { type Agent, agentFor, signUp } from "../support/authFlows";
import { createDevice, postOverland } from "../support/deviceFlows";
import { overlandFixture } from "../support/overlandFixture";
import { recordTransactions } from "../support/recordTransactions";
import { resetDatabase } from "../support/resetDatabase";
import { SoftwareAuthenticator } from "../support/softwareAuthenticator";
import { createTestContext } from "../support/testContext";
import { testOrigin } from "../support/testEnvironment";

/*
 * R3 / design 4.7: "with the mirror off or inert, an upload and each delete run the
 * same statements as 0.11.2". The three snapshots were recorded from the code of
 * 0.11.2 (before the mirror existed); every variant must reproduce them exactly.
 */

const silent = createLogger({ level: "silent" });
const configured: MirrorSettings = {
  target: new URL("http://peer:8080"),
  key: randomBytes(32),
  keyId: "k1",
};

const variants: [string, MirrorSettings | null][] = [
  ["not configured", null],
  ["an invalid variable (inert)", readMirrorSettings({ MIRROR_KEY: "short" }, silent)],
  ["valid variables, switch off", configured],
];

const sqlOf = (transactions: string[][]) =>
  `${transactions.map((tx) => tx.join("\n")).join("\n\n")}\n`;

describe.each(variants)("the statements of 0.11.2 with %s", (_name, mirror) => {
  it("an upload, a range delete, a device delete and an account delete", async () => {
    await resetDatabase();
    const t = await createTestContext({ mirror });
    try {
      await t.ctx.mirror?.refresh();
      expect(t.ctx.mirror?.live ?? false).toBe(false);
      const owner: Agent = agentFor(t.app);
      await signUp(owner, new SoftwareAuthenticator(), "first@example.com");
      const created = await createDevice(owner, { name: "iPhone" });
      const deviceId = created.device.id;

      let stop = recordTransactions(/insert into "ingest_log"/i);
      await postOverland(t.app, created.credentials.accessToken, overlandFixture()).expect(200);
      await t.ctx.background.drain(5_000);
      await expect(sqlOf(stop())).toMatchFileSnapshot("./__snapshots__/statements-upload.sql");

      stop = recordTransactions(/DELETE FROM locations/);
      await owner
        .post(apiPaths.deleteLocations)
        .set("Origin", testOrigin)
        .send({ deviceId, from: "2000-01-01T00:00:00Z", to: "2100-01-01T00:00:00Z" })
        .expect(200);
      await expect(sqlOf(stop())).toMatchFileSnapshot(
        "./__snapshots__/statements-range-delete.sql",
      );

      stop = recordTransactions(/delete from "(devices|users)"/i);
      await owner.delete(apiPaths.devices.one(deviceId)).set("Origin", testOrigin).expect(204);
      await owner
        .delete(apiPaths.me.root)
        .set("Origin", testOrigin)
        .send({ confirmEmail: "first@example.com" })
        .expect(204);
      await expect(sqlOf(stop())).toMatchFileSnapshot("./__snapshots__/statements-deletes.sql");
    } finally {
      await t.close();
    }
  });
});
