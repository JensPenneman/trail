import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { runReplay } from '../ops/run-replay.ts';
import { deviceIdOf, feature, ingest, upload, useSeededShadow } from './support/upload-kit.ts';

const { seeded } = useSeededShadow();
const token = `trl_${'A1b2'.repeat(10)}abc`;
const since = '2026-11-30T10:00:00Z';

/** The stand-in for the former app: it records what it is sent and answers as the former app does, or refuses from batch `refuseFrom` on. */
interface Standin {
  readonly address: string;
  readonly batches: { authorization: string | undefined; times: string[]; features: unknown[] }[];
  refuseFrom: number;
  stop(): Promise<void>;
}
const stoppers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stoppers.splice(0).map((stop) => stop()));
});
async function standin(): Promise<Standin> {
  const batches: Standin['batches'] = [];
  const state = { refuseFrom: Number.POSITIVE_INFINITY };
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on('end', () => {
      const sent = JSON.parse(body) as { locations: { properties: { timestamp: string } }[] };
      const at = batches.length;
      batches.push({
        authorization: request.headers.authorization,
        times: sent.locations.map((one) => one.properties.timestamp),
        features: sent.locations,
      });
      response.statusCode = at >= state.refuseFrom ? 500 : 200;
      response.end(at >= state.refuseFrom ? '{"error":"made up"}' : '{"result":"ok"}');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const stop = () => new Promise<void>((done) => server.close(() => done()));
  stoppers.push(stop);
  const { port } = server.address() as { port: number };
  return {
    address: `http://127.0.0.1:${port}`,
    batches,
    get refuseFrom() {
      return state.refuseFrom;
    },
    set refuseFrom(value: number) {
      state.refuseFrom = value;
    },
    stop,
  };
}

async function setUp() {
  const current = await seeded();
  const old = await standin();
  const directory = await mkdtemp(join(tmpdir(), 'trail-replay-'));
  stoppers.push(() => rm(directory, { recursive: true, force: true }));
  const statePath = join(directory, 'replay.json');
  const run = async (extra: readonly string[] = [], given = token, batch = 3) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runReplay(
      [
        ...extra,
        ...['--device', deviceIdOf(1), '--since', since, '--to', old.address, '--state', statePath],
      ],
      { out: (text) => out.push(text), err: (text) => err.push(text) },
      {
        env: {},
        token: () => Promise.resolve(given),
        open: () =>
          Promise.resolve({
            invoke: current.operator.invoke as never,
            stop: () => Promise.resolve(),
          }),
        batch,
      },
    );
    return { code, out, err };
  };
  return { current, old, statePath, run };
}

/** The app's spelling of keys: `batteryLevel` is sent as `battery_level`. */
const wire = (fields: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      [...key]
        .map((char) => (char === char.toLowerCase() ? char : `_${char.toLowerCase()}`))
        .join(''),
      value,
    ]),
  );
const at = (time: string) => `2026-11-30T${time}.000Z`;

test('sends the positions recorded since the moment, oldest first, in batches, each once; a run again sends nothing and a new one only what is new', async () => {
  const { current, old, run, statePath } = await setUp();
  // Arrival order is not time order, one position is before the moment, one is sent twice.
  await ingest(
    current,
    upload(
      feature('2026-11-30T11:00:03Z'),
      feature('2026-11-30T11:00:01Z'),
      feature('2026-11-30T09:00:00Z'),
    ),
  );
  await ingest(
    current,
    upload(
      feature('2026-11-30T12:10:00Z'),
      feature('2026-11-30T11:00:01Z'),
      feature('2026-11-30T11:30:00Z'),
    ),
  );

  const first = await run();
  expect(first).toEqual({ code: 0, out: ['{"replayed":true,"sent":4,"batches":2}'], err: [] });
  expect(old.batches.map((one) => one.times)).toEqual([
    [at('11:00:01'), at('11:00:03'), at('11:30:00')],
    [at('12:10:00')],
  ]);
  expect(old.batches.every((one) => one.authorization === `Bearer ${token}`)).toBe(true);
  expect((await stat(statePath)).mode & 0o777).toBe(0o600);

  expect((await run()).out).toEqual(['{"replayed":true,"sent":0,"batches":0}']);
  expect(old.batches).toHaveLength(2);

  await ingest(current, upload(feature('2026-11-30T11:45:00Z'), feature('2026-11-30T11:00:03Z')));
  expect((await run()).out).toEqual(['{"replayed":true,"sent":1,"batches":1}']);
  expect(old.batches.at(-1)?.times).toEqual([at('11:45:00')]);
  expect(old.batches).toHaveLength(3);
});

test('carries every member of a position and never a coordinate or the token in what it prints', async () => {
  const { current, old, run } = await setUp();
  await ingest(
    current,
    upload(
      feature(
        '2026-11-30T11:00:00Z',
        wire({
          altitude: 12,
          speed: 3,
          motion: ['walking'],
          batteryLevel: 0.5,
          batteryState: 'charging',
          wifi: 'x',
          extraMember: 'kept',
        }),
        [4.25, 51.5],
      ),
    ),
  );
  const answer = await run();
  expect(answer.code).toBe(0);
  expect(JSON.stringify([answer.out, answer.err])).not.toContain(token);
  expect(JSON.stringify([answer.out, answer.err])).not.toMatch(/51\.5|4\.25/);
  expect(old.batches[0]?.features).toEqual([
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [4.25, 51.5] },
      properties: wire({
        extraMember: 'kept',
        timestamp: at('11:00:00'),
        altitude: 12,
        speed: 3,
        motion: ['walking'],
        batteryLevel: 0.5,
        batteryState: 'charging',
        wifi: 'x',
      }),
    },
  ]);
});

test('a refusal of the former app ends the run at the batch before; the run again goes on after it and repeats none', async () => {
  const { current, old, run, statePath } = await setUp();
  await ingest(
    current,
    upload(
      ...['11:00:01', '11:00:02', '11:00:03', '11:00:04', '11:00:05'].map((time) =>
        feature(`2026-11-30T${time}Z`),
      ),
    ),
  );
  old.refuseFrom = 1;
  const failed = await run();
  expect(failed).toEqual({ code: 1, out: [], err: ['{"code":"former_refused"}'] });
  expect(JSON.parse(await readFile(statePath, 'utf8')).sent).toEqual(
    ['11:00:01', '11:00:02', '11:00:03'].map((time) => Date.parse(at(time))),
  );
  old.refuseFrom = Number.POSITIVE_INFINITY;
  const again = await run();
  expect(again.out).toEqual(['{"replayed":true,"sent":2,"batches":1}']);
  // The refused batch was seen by the stand-in twice (it answered 500 once); nothing taken in was sent again.
  expect(old.batches.map((one) => one.times)).toEqual([
    [at('11:00:01'), at('11:00:02'), at('11:00:03')],
    [at('11:00:04'), at('11:00:05')],
    [at('11:00:04'), at('11:00:05')],
  ]);
});

test('refuses without sending: a token that is none, a state of another run, an address that is none', async () => {
  const { current, old, run, statePath } = await setUp();
  await ingest(current, upload(feature('2026-11-30T11:00:00Z')));
  expect((await run([], 'not-a-token')).err).toEqual(['{"code":"bad_token"}']);
  expect((await run(['--to', 'ftp://elsewhere'])).err).toEqual(['{"code":"no_target"}']);
  expect((await run(['--since', 'yesterday'])).err).toEqual(['{"code":"bad_since"}']);
  expect((await run()).code).toBe(0);
  expect(statePath).toBeTruthy();
  expect((await run(['--device', deviceIdOf(2)])).err).toEqual(['{"code":"state_differs"}']);
  expect(old.batches).toHaveLength(1);
});
