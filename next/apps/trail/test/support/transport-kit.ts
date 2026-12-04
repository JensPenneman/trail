import { ada, type Deployed, goodPassword } from './start-deployed.ts';

const metresPerDegree = 111_195;
const hourMs = 3_600_000;

/** The hour rows (key and text) of the legs, one position every ten seconds from `startedAt`, at a made-up place. */
function journeyHours(startedAt: string, legs: readonly Leg[]) {
  const byHour = new Map<string, unknown[]>();
  let at = Date.parse(startedAt);
  let [east, north] = [0, 0];
  for (const leg of legs) {
    const [toEast, toNorth] = leg.to;
    const steps = leg.minutes * 6;
    const speed = Math.hypot(toEast - east, toNorth - north) / (leg.minutes * 60);
    for (let step = 1; step <= steps; step += 1) {
      const time = at + step * 10_000;
      const key = new Date(Math.floor(time / hourMs) * hourMs).toISOString().slice(0, 13);
      const list = byHour.get(key) ?? [];
      list.push({
        altitude: 21,
        horizontalAccuracy: 8,
        lat: Number(
          (20 + (north + ((toNorth - north) * step) / steps) / metresPerDegree).toFixed(6),
        ),
        lon: Number(
          (
            10 +
            (east + ((toEast - east) * step) / steps) /
              (metresPerDegree * Math.cos((20 * Math.PI) / 180))
          ).toFixed(6),
        ),
        motion: speed > 0.5 ? ['walking'] : ['stationary'],
        recordedAt: new Date(time).toISOString(),
        speed: Number(speed.toFixed(2)),
        verticalAccuracy: 10,
      });
      byHour.set(key, list);
    }
    at += leg.minutes * 60_000;
    [east, north] = leg.to;
  }
  return [...byHour].map(([hour, positions]) => ({
    hour,
    content: JSON.stringify({ mark: 0, positions, visits: [], trips: [], events: [] }),
  }));
}

/** A second person of the tests (made up). */
const bob = {
  personId: '01900000-0000-7000-8000-000000000002',
  email: 'bob@example.test',
  timeZone: 'Asia/Tokyo',
};
/** The two persons of the tests, by id, and their phones. */
export const adaId = ada.personId;
export const bobId = bob.personId;
export const adasPhone = '01900000-0000-7000-8000-0000000000a1';
export const bobsPhone = '01900000-0000-7000-8000-0000000000b1';
/** The first day of the journeys, and the day after. */
export const day = '2026-12-01T00:00:00Z';
export const nextDay = '2026-12-02T00:00:00Z';

/** A leg of a journey: minutes, and where it ends in metres east and north of an invented origin. */
export interface Leg {
  readonly minutes: number;
  readonly to: readonly [east: number, north: number];
}
/** A stay of 50 minutes, a walk of 10 minutes (840 m), a stay of 30 minutes. */
export const stayWalkStay: readonly Leg[] = [
  { minutes: 50, to: [0, 0] },
  { minutes: 10, to: [840, 0] },
  { minutes: 30, to: [840, 0] },
];
/** The same without the last stay: the move is the last segment. */
export const stayWalk: readonly Leg[] = stayWalkStay.slice(0, 2);

/** What a test holds: the deployment, the cookie of each person and the shorthands of the journeys. */
export async function transportWorld(s: Pick<Deployed, 'operator' | 'web'>) {
  await s.operator('people.importPerson', {
    personId: bob.personId,
    email: bob.email,
    timeZone: bob.timeZone,
  });
  const signIn = async (email: string) => {
    await s.operator('auth.signUp', { identifier: email, password: goodPassword });
    const answer = await s.web('POST', '/api/auth/password/login', {
      body: { email, password: goodPassword },
    });
    return { cookie: answer.cookies[0]?.split(';')[0] ?? '' };
  };
  const [forAda, forBob] = [await signIn(ada.email), await signIn(bob.email)];
  for (const [personId, deviceId] of [
    [ada.personId, adasPhone],
    [bob.personId, bobsPhone],
  ] as const)
    await s.operator('devices.importDevice', { personId, deviceId, app: 'overland' });
  /** Gives a device the hours of a journey and queues them as a backfill, as an import and a requeue do. */
  const feed = async (
    personId: string,
    deviceId: string,
    legs: readonly Leg[],
    startedAt = day,
  ) => {
    await s.operator('tracks.importHours', {
      personId,
      deviceId,
      hours: JSON.stringify(journeyHours(startedAt, legs)),
    });
    await queue(deviceId, startedAt);
  };
  /** A backfill range over the day of `from`, which the next pass works out (what a requeue queues). */
  const queue = (deviceId: string, from: string, kind = 'backfill') =>
    s.operator('processing.markDirty', {
      deviceId,
      kind,
      rangeFrom: `${from.slice(0, 10)}T00:00:00Z`,
      rangeTo: `${from.slice(0, 10)}T23:59:59Z`,
    });
  const counts = () =>
    s.operator('processing.status', {}) as Promise<{
      modeOverrides: number;
      dirtyRanges: number;
      segmentDays: number;
    }>;
  /** Passes over the devices until no dirty range is left. */
  const drain = async () => {
    for (let round = 0; (await counts()).dirtyRanges > 0; round += 1) {
      if (round > 20) throw new Error('the dirty ranges did not run out');
      for (const deviceId of [adasPhone, bobsPhone])
        await s.operator('processing.pass', { deviceId });
    }
  };
  const get = (path: string, who = forAda) =>
    s.web('GET', path, { headers: { cookie: who.cookie } });
  const send = (
    method: 'PUT' | 'DELETE',
    path: string,
    body: unknown,
    who = forAda,
    headers: Record<string, string> = {},
  ) =>
    s.web(method, path, {
      ...(body === undefined ? {} : { body }),
      headers: { cookie: who.cookie, ...headers },
    });
  /** The segments of the first day of a device, as the dashboard reads them. */
  const segments = async (deviceId = adasPhone, who = forAda) =>
    (
      JSON.parse(
        (await get(`/api/v1/segments?devices=${deviceId}&from=${day}&to=${nextDay}`, who)).text,
      ) as { items: Record<string, unknown>[]; pending: boolean }
    ).items;
  return { forAda, forBob, feed, queue, counts, drain, get, send, segments };
}
