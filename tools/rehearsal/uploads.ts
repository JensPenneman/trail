import { overlandBatch } from "../load/lib/encoders.js";
import { randomFor } from "../load/lib/random.js";
import { origin } from "./names.ts";
import { rowAt } from "./position.ts";
import type { Env } from "./step.ts";
import { Fail } from "./step.ts";

export interface Upload {
  path: string;
  headers: Record<string, string>;
  body: string;
  points: number;
}

const phone = {
  deviceKey: "made-up",
  uniqueId: "made-up-unique",
  desiredAccuracy: 10,
  visits: [],
  trip: null,
};

/** An Overland upload of the positions at these whole seconds (epoch seconds), built by tools/load's own encoder. */
export function uploadAt(
  seed: number,
  label: string,
  token: string,
  seconds: readonly number[],
): Upload {
  const random = randomFor("t24", "upload", seed, label);
  const points = seconds.map((second) => ({ ...rowAt(0, second * 1000, random).point, t: second }));
  const request = overlandBatch(token, points, 0, phone);
  return {
    path: request.path,
    headers: request.headers,
    body: request.body ?? "",
    points: request.points,
  };
}

/** The seconds from `start` to `start + count - 1`. */
export const consecutive = (start: number, count: number) =>
  Array.from({ length: count }, (_, i) => start + i);

export const baseOf = async (env: Env, name: string): Promise<string> => {
  const port = await env.docker.inspect(
    "containers",
    name,
    '{{(index (index .NetworkSettings.Ports "8080/tcp") 0).HostPort}}',
  );
  if (port.code !== 0 || !/^\d+$/.test(port.stdout.trim())) throw new Fail("no_port");
  return `http://127.0.0.1:${port.stdout.trim()}`;
};

/** Posts an upload to production's route; resolves to the status. */
export async function post(
  env: Env,
  base: string,
  upload: Upload,
  id?: string,
  signal?: AbortSignal,
): Promise<number> {
  const headers = { ...upload.headers, ...(id === undefined ? {} : { "X-Request-Id": id }) };
  return (
    await env.http({
      method: "POST",
      url: `${base}${upload.path}`,
      headers,
      body: upload.body,
      ...(signal && { signal }),
    })
  ).status;
}

/**
 * Posts one upload every 277 s (13 an hour) from now until `stop`, whose result is how many were
 * taken; a post that failed or was refused is kept (the first one) and `stop` throws it as a Fail.
 */
export function hourly(env: Env, base: string, label: string, token: string, behind: number) {
  let sent = 0;
  let failure: Fail | undefined;
  /** Ends a post still on its way when the sender stops: none outlives its step. */
  const ended = new AbortController();
  const cancel = env.every(277_000, () => {
    const seconds = consecutive(Math.floor(env.now() / 1000) - behind + sent * 240, 234);
    const upload = uploadAt(env.counts.seed, `${label}-${sent}`, token, seconds);
    void post(env, base, upload, undefined, ended.signal).then(
      (status) => {
        if (status === 200) sent += 1;
        else failure ??= new Fail("upload", { status, sent });
      },
      () => {
        failure ??= new Fail("upload", { sent });
      },
    );
  });
  return {
    stop(): number {
      cancel();
      ended.abort();
      if (failure !== undefined) throw failure;
      return sent;
    },
  };
}

/** A device made through production's API with the person's session; resolves to its access token. */
export async function createDevice(
  env: Env,
  base: string,
  session: string,
  name: string,
  signal?: AbortSignal,
): Promise<string> {
  const answer = await env.http({
    method: "POST",
    url: `${base}/api/devices`,
    headers: {
      "Content-Type": "application/json",
      Cookie: `trail_session=${session}`,
      Origin: origin,
    },
    body: JSON.stringify({ name, source: "overland" }),
    ...(signal && { signal }),
  });
  const token = /trl_[A-Za-z0-9_-]{43}/.exec(answer.body)?.[0];
  if (answer.status !== 201 || token === undefined)
    throw new Fail("device_not_made", { status: answer.status });
  return token;
}
