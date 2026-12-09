import { randomBytes } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { unknownArgument } from './arguments.ts';
import { codeOf } from './call.ts';
import { type Invoke, openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import type { Streams } from './run-setup.ts';

/** The positions of one batch: the most the phone's own app sends in one upload. */
const batchSize = 1000;
/** What the former app answers an upload that it took in. */
const takenIn = '{"result":"ok"}';

/** Whether a text has the shape of a device token: `trl_` and 43 characters of base64url. */
function isDeviceToken(text: string): boolean {
  const body = text.slice(4);
  return (
    text.startsWith('trl_') &&
    body.length === 43 &&
    [...body].every((char) => /[A-Za-z0-9_-]/.test(char))
  );
}

const numberOf = (value: unknown) => (typeof value === 'number' ? value : undefined);
const snakeKey = (key: string) =>
  [...key].map((char) => (char === char.toLowerCase() ? char : `_${char.toLowerCase()}`)).join('');

/** One stored position as the phone's app sends it: a GeoJSON point whose members the former app reads (a member that is not known is left out). */
function featureOf(position: Record<string, unknown>) {
  const own = {
    timestamp: position.recordedAt,
    altitude: numberOf(position.altitude),
    speed: numberOf(position.speed),
    course: numberOf(position.course),
    horizontalAccuracy: numberOf(position.horizontalAccuracy),
    verticalAccuracy: numberOf(position.verticalAccuracy),
    speedAccuracy: numberOf(position.speedAccuracy),
    courseAccuracy: numberOf(position.courseAccuracy),
    motion: Array.isArray(position.motion) ? position.motion : undefined,
    batteryLevel: numberOf(position.batteryLevel),
    batteryState: typeof position.batteryState === 'string' ? position.batteryState : undefined,
    wifi: typeof position.wifi === 'string' ? position.wifi : undefined,
  };
  const extra =
    typeof position.extra === 'object' && position.extra !== null && !Array.isArray(position.extra)
      ? position.extra
      : {};
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [position.lon, position.lat] },
    // `own` last: a member of `extra` never takes the place of one of the position's own
    properties: {
      ...extra,
      ...Object.fromEntries(
        Object.entries(own)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [snakeKey(key), value]),
      ),
    },
  };
}

/** Where the replay stands: the times (in milliseconds) of the positions the former app took in, kept beside the run so that a run again sends none of them. */
interface Progress {
  readonly device: string;
  readonly since: string;
  readonly sent: readonly number[];
}

async function readProgress(path: string): Promise<Progress | undefined> {
  const text = await readFile(path, 'utf8').catch((error: unknown) => {
    if ((error as { code?: string }).code === 'ENOENT') return undefined;
    throw error;
  });
  if (text === undefined) return undefined;
  const found = (() => {
    try {
      return JSON.parse(text) as Progress;
    } catch {
      return {} as Progress;
    }
  })();
  if (
    typeof found.device !== 'string' ||
    typeof found.since !== 'string' ||
    !Array.isArray(found.sent)
  ) {
    throw new Refusal('state_unreadable');
  }
  return found;
}

/** Writes the progress whole and in place (a file made beside it, then renamed), mode 0600. */
async function writeProgress(path: string, progress: Progress) {
  const temporary = `${path}.${randomBytes(4).toString('hex')}.part`;
  await writeFile(temporary, `${JSON.stringify(progress)}\n`, { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, path);
}

const argumentOf = (argv: readonly string[], name: string) => {
  const at = argv.indexOf(name);
  return at < 0 ? undefined : argv[at + 1];
};

/**
 * The way back, for the positions the new app took in (an ops program): `--device <id>` `--since
 * <instant>` `--to <address of the former app>` `--state <absolute path>`. It reads the device's
 * stored positions recorded at or after the instant, oldest first, and posts them to the former
 * app's `/api/overland` in batches of {@link batchSize}, with the device token, which is read from the
 * terminal without being shown (`deps.token`) and is sent only in the `Authorization` header. A batch
 * counts only when the answer is exactly the text of an upload taken in; then the state file keeps
 * its positions' times, so that a run again (after any stop, and whenever the new app has taken in
 * more since) sends none of them twice, whatever order the phone's uploads came in. The former app
 * ignores a position it holds, which covers the one batch a stop between the answer and the state
 * could send again. Prints one line of counts, or `{ code }`: never a token, a position or an
 * address.
 */
export async function runReplay(
  argv: readonly string[],
  { out, err }: Streams,
  deps: {
    env: Readonly<Record<string, string | undefined>>;
    token: () => Promise<string>;
    open?: typeof openOperator;
    fetch?: typeof fetch;
    batch?: number;
  },
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    if (unknownArgument(argv, [], ['--device', '--since', '--to', '--state'])) {
      throw new Refusal('unknown_argument');
    }
    const device = argumentOf(argv, '--device');
    const since = Temporal.Instant.from(argumentOf(argv, '--since') ?? '');
    const target = URL.parse(argumentOf(argv, '--to') ?? '');
    const state = argumentOf(argv, '--state');
    if (device === undefined || device === '') throw new Refusal('no_device');
    if (target === null || (target.protocol !== 'http:' && target.protocol !== 'https:')) {
      throw new Refusal('no_target');
    }
    if (state === undefined || !isAbsolute(state)) throw new Refusal('no_state');
    const token = await deps.token();
    if (!isDeviceToken(token)) throw new Refusal('bad_token');
    const kept = await readProgress(state);
    if (kept !== undefined && (kept.device !== device || kept.since !== since.toString())) {
      throw new Refusal('state_differs');
    }
    operator = await (deps.open ?? openOperator)(deps.env, 'replay to the former app');
    const { invoke } = operator as { invoke: Invoke };
    const send = deps.fetch ?? fetch;
    const limit = deps.batch ?? batchSize;
    const done = new Set(kept?.sent ?? []);
    let batches = 0;
    let sent = 0;
    let after: string | undefined;
    do {
      const page = (await invoke('tracks.positionsSince', {
        deviceId: device,
        since,
        ...(after === undefined ? {} : { after }),
        limit,
      })) as { items: string; nextCursor?: string };
      after = page.nextCursor;
      const fresh = (JSON.parse(page.items) as Record<string, unknown>[]).filter(
        (position) => !done.has(Date.parse(String(position.recordedAt))),
      );
      if (fresh.length === 0) continue;
      const answer = await send(new URL('/api/overland', target), {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ locations: fresh.map(featureOf) }),
        redirect: 'error',
      }).catch(() => {
        throw new Refusal('former_unreachable');
      });
      if (answer.status !== 200 || (await answer.text()) !== takenIn) {
        throw new Refusal('former_refused');
      }
      for (const position of fresh) done.add(Date.parse(String(position.recordedAt)));
      await writeProgress(state, { device, since: since.toString(), sent: [...done] });
      sent += fresh.length;
      batches += 1;
    } while (after !== undefined);
    out(JSON.stringify({ replayed: true, sent, batches }));
    return 0;
  } catch (error) {
    err(
      JSON.stringify({
        code:
          error instanceof Refusal
            ? error.code
            : (codeOf(error) ?? (error instanceof RangeError ? 'bad_since' : 'failed')),
      }),
    );
    return error instanceof Refusal && error.code === 'not_a_terminal' ? 2 : 1;
  } finally {
    await operator?.stop();
  }
}
