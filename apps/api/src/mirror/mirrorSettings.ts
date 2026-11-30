import { isIP } from "node:net";
import type { Logger } from "pino";

export interface MirrorSettings {
  /** `http://<single-label host name>:<port>`: a container on one of the app's own networks. */
  target: URL;
  /** The 32-byte HMAC key. */
  key: Buffer;
  keyId: string;
}

const targetPattern = /^http:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?):([0-9]{1,5})\/?$/i;
const keyIdPattern = /^[A-Za-z0-9._-]{1,64}$/;
const mirrorVariables = ["MIRROR_TARGET_URL", "MIRROR_KEY", "MIRROR_KEY_ID"];

/**
 * The peer must be a name, in no notation of an address: the URL parser reads
 * a label such as `08`, `2130706433` or `0x7f000001` as an address (or throws),
 * so a host the parser changes or throws on is refused, and so is any address.
 */
function parseTarget(url: string | undefined): URL | null {
  const match = targetPattern.exec(url ?? "");
  const port = Number(match?.[2]);
  if (match === null || !(port >= 1 && port <= 65_535)) return null;
  try {
    const target = new URL(match[0]);
    return isIP(target.hostname) === 0 && target.hostname === (match[1] ?? "").toLowerCase()
      ? target
      : null;
  } catch {
    return null;
  }
}

/** The name of the first invalid variable, or the settings. */
function parse(env: NodeJS.ProcessEnv): MirrorSettings | string {
  const { MIRROR_TARGET_URL: url, MIRROR_KEY: encodedKey, MIRROR_KEY_ID: keyId } = env;
  const target = parseTarget(url);
  if (target === null) return "MIRROR_TARGET_URL";
  const key = Buffer.from(encodedKey ?? "", "base64");
  if (key.length !== 32 || key.toString("base64") !== encodedKey) return "MIRROR_KEY";
  if (keyId === undefined || !keyIdPattern.test(keyId)) return "MIRROR_KEY_ID";
  return { target, key, keyId };
}

/**
 * Reads the mirror's three variables apart from Trail's configuration, so no
 * value of them can stop the app from starting: anything absent, invalid or
 * that throws gives null (the mirror stays inert) and one log line naming the
 * variable, never its value. The configuration schema strips these variables,
 * so an older Trail ignores them.
 */
export function readMirrorSettings(env: NodeJS.ProcessEnv, logger: Logger): MirrorSettings | null {
  let result: MirrorSettings | string | null = null;
  try {
    if (!mirrorVariables.some((name) => env[name] !== undefined)) {
      logger.info("mirror inert: not configured");
      return null;
    }
    result = parse(env);
  } catch {
    // Nothing a variable holds may throw out of here: inert, no name to give.
  }
  if (typeof result === "object" && result !== null) return result;
  logger.warn({ variable: result }, "mirror inert: a variable is missing or invalid");
  return null;
}
