/*
 * Made-up positions shaped like the phone's: a day of stops (home, work, lunch, gym) joined by
 * walks and drives along invented polylines, one point at a random whole second, accuracy, speed,
 * course, altitude, motion, battery, a Wi-Fi name while still, and the members Overland adds
 * (`extra`). No real place and no real position: the area is invented and a seeded generator makes
 * the same points for the same arguments.
 */

const hourMs = 3_600_000;
const origin = { lat: 20.0, lon: 10.0 };
const metresPerDegree = 111_195;

/** A seeded generator (mulberry32): the same arguments give the same points. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Place = readonly [number, number];
/** Where a stay is, in metres east and north of the origin. */
const home: Place = [0, 0];
const work: Place = [6000, 4000];
const lunch: Place = [6400, 4300];
const gym: Place = [2500, 5200];

/** The day: from minute to minute of the day, a stay at a place or a move to the next. */
const day: readonly {
  readonly to: number;
  readonly from: Place;
  readonly at: Place;
  readonly speed: number;
}[] = [
  { to: 420, from: home, at: home, speed: 0 },
  { to: 460, from: home, at: work, speed: 11 },
  { to: 720, from: work, at: work, speed: 0 },
  { to: 735, from: work, at: lunch, speed: 1.4 },
  { to: 790, from: lunch, at: lunch, speed: 0 },
  { to: 805, from: lunch, at: work, speed: 1.4 },
  { to: 1020, from: work, at: work, speed: 0 },
  { to: 1065, from: work, at: gym, speed: 12 },
  { to: 1140, from: gym, at: gym, speed: 0 },
  { to: 1185, from: gym, at: home, speed: 10 },
  { to: 1440, from: home, at: home, speed: 0 },
];

const wifiNames = ['Home-5G', 'Büro 2.4', 'Guest'];
const round = (value: number, places: number) => Number(value.toFixed(places));

/** The position of the phone at a minute of the day, in metres, and whether it is moving. */
function placeAt(minute: number, next: () => number) {
  const start = day.findIndex((part) => minute < part.to);
  const part = day[start];
  if (part === undefined) throw new Error('no part of the day');
  const before = day[start - 1]?.to ?? 0;
  const share = part.speed === 0 ? 0 : (minute - before) / (part.to - before);
  const jitter = part.speed === 0 ? 6 : 3;
  return {
    east: part.from[0] + (part.at[0] - part.from[0]) * share + (next() - 0.5) * jitter,
    north: part.from[1] + (part.at[1] - part.from[1]) * share + (next() - 0.5) * jitter,
    speed: part.speed,
  };
}

/** One stored position, as the hour rows of tracks hold it, at epoch milliseconds `at`. */
function positionAt(at: number, next: () => number) {
  const minute = Math.floor((at % (24 * hourMs)) / 60_000);
  const { east, north, speed } = placeAt(minute, next);
  const moving = speed > 0;
  return {
    altitude: round(20 + next() * 4, 1),
    batteryLevel: round(0.2 + next() * 0.8, 2),
    batteryState: 'unplugged',
    course: moving ? round(next() * 360, 1) : null,
    courseAccuracy: moving ? round(5 + next() * 20, 1) : null,
    extra: Object.fromEntries([
      ['activity', 'other'],
      ['deferred', 0],
      ['desired_accuracy', 10],
      ['pauses', false],
      ['unique_id', 'made-up-device'],
    ]),
    horizontalAccuracy: round(5 + next() * 30, 1),
    lat: round(origin.lat + north / metresPerDegree, 6),
    lon: round(origin.lon + east / (metresPerDegree * Math.cos((origin.lat * Math.PI) / 180)), 6),
    motion: moving ? (speed > 3 ? ['automotive'] : ['walking']) : ['stationary'],
    recordedAt: new Date(at).toISOString(),
    speed: moving ? round(speed * (0.8 + next() * 0.4), 2) : round(next() * 0.3, 2),
    speedAccuracy: round(1 + next() * 3, 1),
    verticalAccuracy: round(3 + next() * 10, 1),
    wifi: moving ? null : (wifiNames[Math.floor(next() * wifiNames.length)] ?? null),
  };
}

/**
 * Hour rows of made-up positions: `hours` consecutive UTC hours from `startedAt` (an hour's start
 * as an ISO text), `total` positions in all, spread over the hours (the first hours take the
 * remainder), each at a random whole second of its hour. Answers each hour's key
 * (`YYYY-MM-DDTHH`) and its row text in the shape of tracks' hour rows. With `positionBytes` each
 * position is padded with a made-up note in `extra` to about that many bytes of text.
 */
export function madeUpHours(
  startedAt: string,
  hours: number,
  total: number,
  seed = 1,
  positionBytes = 0,
): { hour: string; content: string }[] {
  const start = Date.parse(startedAt);
  const next = random(seed);
  return Array.from({ length: hours }, (_, index) => {
    const count = Math.floor(total / hours) + (index < total % hours ? 1 : 0);
    const seconds = new Set<number>();
    while (seconds.size < Math.min(count, 3600)) seconds.add(Math.floor(next() * 3600));
    const positions = [...seconds]
      .sort((a, b) => a - b)
      .map((second) => positionAt(start + index * hourMs + second * 1000, next))
      .map((position) => {
        const pad = positionBytes - JSON.stringify(position).length - 1;
        return pad > 0
          ? { ...position, extra: { ...position.extra, note: 'n'.repeat(pad - 10) } }
          : position;
      });
    return {
      hour: new Date(start + index * hourMs).toISOString().slice(0, 13),
      content: JSON.stringify({ mark: 0, positions, visits: [], trips: [], events: [] }),
    };
  });
}
