import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { directory, problems } from "./support/lines";
import { createRole } from "./support/role";
import { exportLines, exportRun, roleName } from "./support/server";
import { buildWorld, type World } from "./support/world";

type Line = Record<string, unknown>;
let world: World;
let role: Awaited<ReturnType<typeof createRole>>;
beforeAll(async () => {
  role = await createRole();
  expect(role.created.code).toBe(0);
  world = await buildWorld();
});
afterAll(async () => role.drop());

describe("the directory export, under the read-only role", () => {
  it("holds the state with the snapshot's time alone, every person and device by id, and the end", async () => {
    const lines = (await exportLines("directory", roleName)).map(
      (line) => JSON.parse(line) as Line,
    );
    expect(lines.flatMap((line) => problems(line, directory))).toEqual([]);
    expect(lines.map((line) => line["line"])).toEqual([
      "state",
      "person",
      "person",
      "device",
      "device",
      "device",
      "end",
    ]);
    const devices = lines.filter((line) => line["line"] === "device");
    expect(devices.map((line) => line["deviceId"])).toEqual(
      Object.values(world.devices).toSorted(),
    );
    expect(devices.map((line) => line["app"]).toSorted()).toEqual([
      "overland",
      "overland",
      "owntracks",
    ]);
    expect(lines.at(-1)).toEqual({ line: "end", counts: { person: 2, device: 3 } });
  });

  it("carries nothing of the records, the rejects, the log or the outbox", async () => {
    const text = (await exportLines("directory", roleName)).join("\n");
    expect(text).not.toMatch(/"line" ?: ?"(position|visit|trip|event|reject|log|outbox)"/);
  });

  it("gives the same bytes on a second run, apart from the snapshot's time", async () => {
    const [first = [], second = []] = [
      await exportLines("directory", roleName),
      await exportLines("directory", roleName),
    ];
    expect(second.slice(1)).toEqual(first.slice(1));
  });

  it("has a counts mode that is the whole export's `end` line alone, and refuses another mode", async () => {
    const whole = await exportLines("whole", roleName);
    expect(await exportLines("counts", roleName)).toEqual(whole.slice(-1));
    const refused = await exportRun("neither", roleName);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toBe("");
  });
});
