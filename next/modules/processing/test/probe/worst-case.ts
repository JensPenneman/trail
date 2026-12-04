/*
 * The worst case of probe P0 for the window's growth: one stored stop that runs 26 hours out of the
 * window on one side and 24 hours on the other (more than a pass takes), over hours that hold
 * far more positions than a pass takes. Seeded the way the real state arises: a stop is stored
 * while its hours are thin, then the phone uploads its buffered positions into the same hours.
 * Made-up positions only. Never run in the check: its figures depend on the machine.
 */
import { journeyHours } from '../support/journey.ts';
import { madeUpHours } from '../support/made-up-hours.ts';
import type { Call } from '../support/seed-device.ts';

const hourMs = 3_600_000;
const begin = Date.parse('2026-12-01T00:00:00.000Z');
/** The hours of the stop, as counts from the start: hours 12 to 119. */
const first = 12;
const last = 119;
/** The window of the measured pass, 36 hours, and the positions an hour holds there and around it. */
const window = { from: 60, to: 95 } as const;
const perHourInWindow = 1600;
const perHourAround = 3600;

const hourText = (hour: number) => new Date(begin + hour * hourMs).toISOString().slice(0, 13);
const at = (hour: number, tail: string) => `${hourText(hour)}${tail}`;

/** One made-up Overland record with the properties a phone sends (about 400 bytes stored). */
const feature = (when: number, place?: { lat: number; lon: number; speed: number }) =>
  ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [place?.lon ?? 10.0001, place?.lat ?? 20.0001] },
    properties: Object.fromEntries([
      ['timestamp', new Date(when).toISOString()],
      ['altitude', 21.4],
      ['speed', place?.speed ?? 0.1],
      ['horizontal_accuracy', 8.5],
      ['vertical_accuracy', 6.1],
      ['course', 0],
      ['course_accuracy', 20],
      ['speed_accuracy', 1.5],
      ['motion', [(place?.speed ?? 0) > 3 ? 'automotive' : 'stationary']],
      ['battery_level', 0.82],
      ['battery_state', 'unplugged'],
      ['wifi', 'MadeUpNet-5G'],
      ['activity', 'other'],
      ['deferred', 0],
      ['desired_accuracy', 10],
      ['pauses', false],
      ['unique_id', 'made-up-device'],
      ['device_id', 'made-up-device'],
    ]),
  }) as const;

/** The seconds of an hour that the thin stage did not use (it has one position every ten seconds), first `count`. */
const extraSeconds = (count: number) =>
  Array.from({ length: 3600 }, (_, second) => second)
    .filter((second) => second % 10 !== 0)
    .slice(0, count);

export interface Seeded {
  readonly from: string;
  readonly to: string;
  readonly stored: readonly { kind: string; from: string; to: string }[];
}

/**
 * Seeds the device (thin hours, one stop over them), makes the stop one, then adds the dense
 * positions to the hours. Answers the dirty range of the pass to measure and the stored segments.
 */
export async function seedWorstCase(
  call: Call,
  moving: boolean,
  ids: { personId: string; deviceId: string },
  tokenHash: string,
  segments: () => Promise<{ kind: string; startT: number; endT: number }[]>,
): Promise<Seeded> {
  await call('people.importPerson', { personId: ids.personId, timeZone: 'UTC' });
  await call('devices.importDevice', { ...ids, app: 'overland', tokenHash });
  const thin = journeyHours(at(first, ':00:00.000Z'), [
    { minutes: (last - first + 1) * 60, to: [0, 0] },
  ]);
  await call('tracks.importHours', { ...ids, hours: JSON.stringify(thin) });
  const dirty = (from: number, to: number, kind: string) =>
    call('processing.markDirty', {
      deviceId: ids.deviceId,
      kind,
      rangeFrom: at(from, ':00:00.000Z'),
      rangeTo: at(to, ':59:59.000Z'),
    });
  const drain = async () => {
    for (let round = 0; ; round += 1) {
      if (round > 50) throw new Error('the dirty rows did not run out');
      await call('processing.pass', { deviceId: ids.deviceId });
      if (((await call('processing.status', {})) as { dirtyRanges: number }).dirtyRanges === 0)
        return;
    }
  };
  // Three windows of 36 hours, then two repairs that join the stops across the seams.
  await dirty(first, last, 'backfill');
  await drain();
  for (const seam of [48, 84]) {
    await dirty(seam - 2, seam + 1, 'repair');
    await drain();
  }
  const stops = (await segments()).filter((segment) => segment.kind === 'stop');
  const stop = stops.find(
    (candidate) =>
      candidate.startT <= (begin + (window.from - 20) * hourMs) / 1000 &&
      candidate.endT >= (begin + (window.to + 20) * hourMs) / 1000,
  );
  if (stop === undefined) throw new Error('no stop runs 20 hours out of the window on each side');
  // With `moving` the hours of the window hold the day of `made-up-hours.ts` (drives between its
  // places, over the tiles of the map import) instead of the stop's own place.
  const day = moving
    ? madeUpHours(
        at(window.from, ':00:00.000Z'),
        window.to - window.from + 1,
        (window.to - window.from + 1) * (perHourInWindow - 360),
      )
    : [];
  // The phone's buffered positions arrive in the same hours: one upload an hour.
  for (let hour = first; hour <= last; hour += 1) {
    const inWindow = hour >= window.from && hour <= window.to;
    const count = (inWindow ? perHourInWindow : perHourAround) - 360;
    const base = begin + hour * hourMs;
    const placed = moving && inWindow ? day[hour - window.from] : undefined;
    const locations =
      placed === undefined
        ? extraSeconds(count).map((second) => feature(base + second * 1000))
        : (
            JSON.parse(placed.content).positions as {
              recordedAt: string;
              lat: number;
              lon: number;
              speed: number;
            }[]
          ).map((position) => feature(Date.parse(position.recordedAt), position));
    await call('tracks.ingest', {
      ...ids,
      payload: JSON.stringify({
        locations,
      }),
      receivedAt: Temporal.Instant.from('2026-12-05T00:00:00.000Z'),
    });
  }
  // The uploads marked their hours dirty (live): the driver removes those rows, so that the one
  // pass to measure is the window's repair.
  await dirty(window.from, window.to, 'repair');
  return {
    from: at(window.from, ':00:00.000Z'),
    to: at(window.to, ':59:59.000Z'),
    stored: stops.map((segment) => ({
      kind: segment.kind,
      from: new Date(segment.startT * 1000).toISOString(),
      to: new Date(segment.endT * 1000).toISOString(),
    })),
  };
}
