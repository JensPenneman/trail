import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/logging/createLogger";
import { readMirrorSettings } from "../../src/mirror/mirrorSettings";

const key = randomBytes(32).toString("base64");
const valid = {
  MIRROR_TARGET_URL: "http://trail-next-app:8080",
  MIRROR_KEY: key,
  MIRROR_KEY_ID: "k1",
};

function read(env: NodeJS.ProcessEnv) {
  const lines: string[] = [];
  const logger = createLogger({
    level: "info",
    destination: { write: (l: string) => lines.push(l) },
  });
  return { settings: readMirrorSettings(env, logger), lines };
}

describe("the mirror's variables (R3: none can stop the app from starting)", () => {
  it("reads three valid variables", () => {
    const { settings } = read(valid);
    expect(settings?.target.origin).toBe("http://trail-next-app:8080");
    expect(settings?.key.length).toBe(32);
    expect(settings?.keyId).toBe("k1");
  });

  it("is inert, with one log line, when nothing is set", () => {
    const { settings, lines } = read({});
    expect(settings).toBeNull();
    expect(lines).toHaveLength(1);
  });

  const hostile = "x".repeat(100_000);
  const invalid: [string, NodeJS.ProcessEnv][] = [
    ["a target over https", { ...valid, MIRROR_TARGET_URL: "https://trail-next-app:8080" }],
    ["a target with a path", { ...valid, MIRROR_TARGET_URL: "http://trail-next-app:8080/x" }],
    ["a dotted host", { ...valid, MIRROR_TARGET_URL: "http://trail-next-app.lan:8080" }],
    ["an address", { ...valid, MIRROR_TARGET_URL: "http://10.0.0.5:8080" }],
    ["a target without a port", { ...valid, MIRROR_TARGET_URL: "http://trail-next-app" }],
    // R9 a, b: a label the URL parser reads as an address (or throws on) is no name.
    ...[
      "08",
      "4294967296",
      "99999999999",
      "0",
      "2130706433",
      "3232235777",
      "0x7f000001",
      "0X7F000001",
      "0x",
      "[::1]",
      "[fe80::1]",
      "1.2.3.4",
      "127.1",
      "0177.0.0.1",
    ].map((host): [string, NodeJS.ProcessEnv] => [
      `the address-like host ${host}`,
      { ...valid, MIRROR_TARGET_URL: `http://${host}:8080` },
    ]),
    ["port 0", { ...valid, MIRROR_TARGET_URL: "http://trail-next-app:0" }],
    ["port 65536", { ...valid, MIRROR_TARGET_URL: "http://trail-next-app:65536" }],
    ["port 99999", { ...valid, MIRROR_TARGET_URL: "http://trail-next-app:99999" }],
    ["credentials in the target", { ...valid, MIRROR_TARGET_URL: "http://u:p@peer:80" }],
    ["an empty target", { ...valid, MIRROR_TARGET_URL: "" }],
    ["a hostile target", { ...valid, MIRROR_TARGET_URL: hostile }],
    ["a missing target", { MIRROR_KEY: key, MIRROR_KEY_ID: "k1" }],
    ["a key of 31 bytes", { ...valid, MIRROR_KEY: randomBytes(31).toString("base64") }],
    ["a key of 33 bytes", { ...valid, MIRROR_KEY: randomBytes(33).toString("base64") }],
    [
      "a key that is not canonical base64",
      { ...valid, MIRROR_KEY: `${key.slice(0, 40)}\n${key.slice(40)}` },
    ],
    ["a key that is not base64", { ...valid, MIRROR_KEY: "not base64 at all!" }],
    ["a hostile key", { ...valid, MIRROR_KEY: hostile }],
    ["a missing key", { MIRROR_TARGET_URL: valid.MIRROR_TARGET_URL, MIRROR_KEY_ID: "k1" }],
    ["an empty key id", { ...valid, MIRROR_KEY_ID: "" }],
    ["a key id with a space", { ...valid, MIRROR_KEY_ID: "k 1" }],
    ["a key id of 65 characters", { ...valid, MIRROR_KEY_ID: "k".repeat(65) }],
    ["a missing key id", { MIRROR_TARGET_URL: valid.MIRROR_TARGET_URL, MIRROR_KEY: key }],
  ];

  it("is inert, with one line that names no value, when reading a variable throws", () => {
    const env = { ...valid };
    Object.defineProperty(env, "MIRROR_KEY", {
      get() {
        throw new Error(`boom ${valid.MIRROR_KEY}`);
      },
    });
    const { settings, lines } = read(env);
    expect(settings).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain(valid.MIRROR_KEY);
  });

  it("names the variable that is invalid, and only that", () => {
    const { lines } = read({ ...valid, MIRROR_TARGET_URL: "http://08:8080" });
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ variable: "MIRROR_TARGET_URL" });
  });

  it.each(invalid)("is inert, never throws and logs no value for %s", (_name, env) => {
    const { settings, lines } = read(env);
    expect(settings).toBeNull();
    expect(lines).toHaveLength(1);
    for (const value of [env["MIRROR_KEY"], env["MIRROR_TARGET_URL"]]) {
      if (value !== undefined && value.length > 3) expect(lines[0]).not.toContain(value);
    }
  });
});
