import { expect, test } from 'vitest';
import { contentOf } from '../support/content-of.ts';
import { deleteRangeWire } from '../support/deletion-message.ts';
import { holdAfterFirstRead } from '../support/hold-units.ts';
import { runPass } from '../support/run-pass.ts';
import { bodyOf } from '../support/sign-message.ts';
import { key } from '../support/start-shadow.ts';
import { feature, upload } from '../support/upload-kit.ts';
import { uploadBody, uploadWire } from '../support/upload-message.ts';
import { useRealShadow } from './real-shadow.ts';

const seeded = useRealShadow();
const at = (time: string) => `2026-11-30T${time}.000Z`;
const one = (time: string) => upload(feature(at(time)));

/** Holds the first scan of the pass after its first read of rows of `entity`; answers its release and a promise of its end. */
function scanHeldAfterRead(
  current: Awaited<ReturnType<typeof seeded>>,
  picked: object,
  entity: string,
) {
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const gated: number[] = [];
  holdAfterFirstRead(current.runtime.adapter, entity, async (n) => {
    gated.push(n);
    if (n > 0) return;
    reached.resolve();
    await release.promise;
  });
  const scanning = current.operator.invoke('tracks.applyRangeDeletions', picked as never);
  return { reached: reached.promise, release: release.resolve, scanning, gated };
}

test('an upload merged into a row the pass is working on is not lost: the pass writes from the row it loaded, fails on its version and runs again', async () => {
  const current = await seeded();
  await current.post(uploadBody(uploadWire(1, { payload: one('10:05:00') })));
  await current.post(bodyOf(key, deleteRangeWire(2, at('10:00:00'), at('10:30:00'))));
  const picked = await current.operator.invoke('tracks.applyRangeDeletions', {});
  const held = scanHeldAfterRead(current, picked, 'tracks.trackHour');
  await held.reached;
  // The upload comes after the deletion: it replaces the hidden record and takes the row's next version.
  await current.post(uploadBody(uploadWire(3, { payload: one('10:06:00') })));
  held.release();
  expect(await held.scanning).toEqual({});
  // The units that read hour rows: the held scan, the upload, and the scan again after it failed on the version.
  expect(held.gated).toEqual([0, 1, 2]);
  expect(Object.values(await contentOf(current))).toMatchObject([
    { mark: 1, positions: [{ recordedAt: at('10:06:00') }] },
  ]);
  expect(await current.rows('tracks.rangeDeletion')).toMatchObject([{ done: true }]);
});

test('a deletion recorded while the pass runs stays pending after that scan and is done by the next, with its records gone', async () => {
  const current = await seeded();
  await current.post(
    uploadBody(
      uploadWire(1, { payload: upload(feature(at('10:05:00')), feature(at('10:40:00'))) }),
    ),
  );
  await current.post(bodyOf(key, deleteRangeWire(2, at('10:00:00'), at('10:30:00'))));
  const picked = await current.operator.invoke('tracks.applyRangeDeletions', {});
  // Held after the scan has read the pending deletions and before it reads anything else.
  const held = scanHeldAfterRead(current, picked, 'tracks.rangeDeletion');
  await held.reached;
  await current.post(bodyOf(key, deleteRangeWire(3, at('10:35:00'), at('10:45:00'))));
  held.release();
  expect(await held.scanning).toEqual({});
  expect(
    (await current.rows('tracks.rangeDeletion')).map((row) => [row.n, row.done]).sort(),
  ).toEqual([
    [1, true],
    [2, false],
  ]);
  // The scan wrote the row with the mark 1: the deletion numbered 2 still hides its record in the range.
  expect(Object.values(await contentOf(current))).toMatchObject([
    { mark: 1, positions: [{ recordedAt: at('10:40:00') }] },
  ]);
  await runPass(current.operator);
  expect(await contentOf(current)).toEqual({});
  expect((await current.rows('tracks.rangeDeletion')).every((row) => row.done === true)).toBe(true);
});
