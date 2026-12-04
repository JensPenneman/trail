/*
 * A short made-up journey as hour rows: legs of minutes, each from where the last ended to a place
 * in metres east and north of an invented origin, one position every ten seconds. A leg that stays
 * where it is is a stay; one that moves is a walk (about 1.4 m/s) or a ride, as the distance says.
 */
const metresPerDegree = 111_195;
const hourMs = 3_600_000;
const origin = { lat: 20.0, lon: 10.0 };

const position = (at: number, east: number, north: number, speed: number) => ({
  altitude: 21,
  horizontalAccuracy: 8,
  lat: Number((origin.lat + north / metresPerDegree).toFixed(6)),
  lon: Number(
    (origin.lon + east / (metresPerDegree * Math.cos((origin.lat * Math.PI) / 180))).toFixed(6),
  ),
  motion: speed > 0.5 ? ['walking'] : ['stationary'],
  recordedAt: new Date(at).toISOString(),
  speed: Number(speed.toFixed(2)),
  verticalAccuracy: 10,
});

export interface Leg {
  readonly minutes: number;
  readonly to: readonly [east: number, north: number];
}

/** The hour rows (key and text, in the shape of tracks' hour rows) of the legs, from `startedAt`. */
export function journeyHours(
  startedAt: string,
  legs: readonly Leg[],
  from: readonly [number, number] = [0, 0],
): { hour: string; content: string }[] {
  const byHour = new Map<string, ReturnType<typeof position>[]>();
  let at = Date.parse(startedAt);
  let [east, north] = from;
  for (const leg of legs) {
    const steps = leg.minutes * 6;
    const [toEast, toNorth] = leg.to;
    const speed = Math.hypot(toEast - east, toNorth - north) / (leg.minutes * 60);
    for (let step = 1; step <= steps; step += 1) {
      const at2 = at + step * 10_000;
      const key = new Date(Math.floor(at2 / hourMs) * hourMs).toISOString().slice(0, 13);
      const list = byHour.get(key) ?? [];
      list.push(
        position(
          at2,
          east + ((toEast - east) * step) / steps,
          north + ((toNorth - north) * step) / steps,
          speed,
        ),
      );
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
