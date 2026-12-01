import { describe, expect, test } from 'vitest';
import { contentOf } from './support/content-of.ts';
import { deleteRangeWire } from './support/deletion-message.ts';
import { failOnce } from './support/fail-once.ts';
import { runPass } from './support/run-pass.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();
interface Step {
  readonly deviceId?: string;
  readonly through?: number;
  readonly after?: string;
}
/** The start of hour `h` of a made-up day, as the hour row's text and as an ISO time. */
const hourStart = (h: number) => new Date(Date.UTC(2026, 10, 1, h)).toISOString();
const hourKey = (h: number) => hourStart(h).slice(0, 13);
const onePerHour = (count: number) =>
  upload(...Array.from({ length: count }, (_, h) => feature(hourStart(h))));
const deletionOf = (n: number, from: number, to: number) =>
  bodyOf(key, deleteRangeWire(n, hourStart(from), hourStart(to)));

/** A device with 60 hour rows of one position each, and a deletion over the first 30 hours recorded. */
async function sixtyHours() {
  const current = await seeded();
  await current.post(uploadBody(uploadWire(1, { payload: onePerHour(60) })));
  await current.post(deletionOf(2, 0, 30));
  return current;
}

describe('the pass', () => {
  test('over 60 hour rows with a deletion over 30 takes three scan calls, leaves the rows outside unwritten, empties and archives the rest, and marks the deletion done', async () => {
    const current = await sixtyHours();
    const before = new Map(
      (await current.rows('tracks.trackHour')).map((row) => [row.id, row.version]),
    );
    // One call to pick the device, three scans (24, 24 and 12 rows), one more pick that finds nothing.
    expect(await runPass(current.operator)).toBe(5);
    const rows = await current.rows('tracks.trackHour');
    const archived = rows.filter((row) => row.archivedAt !== undefined);
    expect(archived).toHaveLength(30);
    for (const row of archived) {
      expect(row).toMatchObject({ content: '', hour: `x${String(row.id)}` });
    }
    for (const row of rows.filter((one) => one.archivedAt === undefined)) {
      expect(row.version).toBe(before.get(row.id));
    }
    expect(Object.keys(await contentOf(current)).sort()).toEqual(
      Array.from({ length: 30 }, (_, h) => hourKey(h + 30)),
    );
    expect(await current.rows('tracks.rangeDeletion')).toMatchObject([
      { done: true, rangeFrom: '', rangeTo: '', n: 1 },
    ]);
    // An emptied hour is free again: an upload into it makes its row.
    await current.post(uploadBody(uploadWire(3, { payload: upload(feature(hourStart(0))) })));
    expect((await contentOf(current))[hourKey(0)]).toMatchObject({
      mark: 1,
      positions: { length: 1 },
    });
  });

  test('beside uploads keeps what an upload wrote between two calls, and leaves a deletion recorded mid-scan pending for the next scan', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: onePerHour(60) })));
    const idOfHour = new Map(
      (await current.rows('tracks.trackHour')).map((row) => [row.hour, String(row.id)]),
    );
    await current.post(deletionOf(2, 0, 60));
    const picked = (await current.operator.invoke('tracks.applyRangeDeletions', {})) as Step;
    const first = (await current.operator.invoke(
      'tracks.applyRangeDeletions',
      picked as never,
    )) as Step;
    // The first call scanned the 24 rows with the smallest ids: those hours are scanned, the rest are not.
    const byId = [...idOfHour].sort(([, a], [, b]) => (a < b ? -1 : 1));
    const scannedHour = String(byId[0]?.[0]);
    const unscannedHour = String(byId[59]?.[0]);
    const afterStart = (hour: string, ms: number) =>
      new Date(Date.parse(`${hour}:00:00.000Z`) + ms).toISOString();
    const quarterToOn = afterStart(unscannedHour, 45 * 60 * 1000);
    await current.post(
      uploadBody(uploadWire(3, { payload: upload(feature(afterStart(scannedHour, 1000))) })),
    );
    // The unscanned hour gets a record the mid-scan deletion will hide and one it will not.
    await current.post(
      uploadBody(
        uploadWire(4, {
          payload: upload(feature(afterStart(unscannedHour, 1000)), feature(quarterToOn)),
        }),
      ),
    );
    const midScan = deleteRangeWire(
      5,
      `${unscannedHour}:00:00.000Z`,
      `${unscannedHour}:30:00.000Z`,
    );
    await current.post(bodyOf(key, midScan));
    for (let step = first; step.deviceId !== undefined; ) {
      step = (await current.operator.invoke('tracks.applyRangeDeletions', step as never)) as Step;
    }
    const states = (await current.rows('tracks.rangeDeletion')).map((row) => [row.n, row.done]);
    expect(states.sort()).toEqual([
      [1, true],
      [2, false],
    ]);
    const scanned = await contentOf(current);
    expect(scanned[scannedHour]).toMatchObject({ mark: 1, positions: { length: 1 } });
    // The scan removed the original position of the unscanned hour (deletion 1) and the record that
    // deletion 2 hides, though that one is still pending; the record written after deletion 1 and
    // outside deletion 2 is there.
    expect(scanned[unscannedHour]).toMatchObject({
      mark: 1,
      positions: [{ recordedAt: quarterToOn }],
    });
    await runPass(current.operator);
    const kept = await contentOf(current);
    expect(kept[scannedHour]).toMatchObject({ mark: 1, positions: { length: 1 } });
    expect(kept[unscannedHour]).toMatchObject({ positions: [{ recordedAt: quarterToOn }] });
    expect(Object.keys(kept).sort()).toEqual([scannedHour, unscannedHour].sort());
    expect((await current.rows('tracks.rangeDeletion')).every((row) => row.done === true)).toBe(
      true,
    );
  });

  test('run twice, and run again at once after a failed call, ends as run once', async () => {
    const current = await sixtyHours();
    failOnce(current.runtime.adapter, 'tracks.trackHour');
    await expect(runPass(current.operator)).rejects.toThrow();
    const calls = await runPass(current.operator);
    expect(calls).toBe(5);
    const settled = await current.rows('tracks.trackHour');
    expect(await runPass(current.operator)).toBe(1);
    expect(await current.rows('tracks.trackHour')).toEqual(settled);
    expect(Object.keys(await contentOf(current))).toHaveLength(30);
  });
});
