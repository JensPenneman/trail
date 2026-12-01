import { expect, test } from 'vitest';
import { deleteDeviceWire, deleteRangeWire } from './support/deletion-message.ts';
import { runPass } from './support/run-pass.ts';
import { bodyOf } from './support/sign-message.ts';
import { spyDrafts } from './support/spy-drafts.ts';
import { key } from './support/start-shadow.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();
const hourStart = (h: number) => new Date(Date.UTC(2026, 10, 1, h)).toISOString();
const minutesAfter = (h: number, minutes: number) =>
  new Date(Date.UTC(2026, 10, 1, h, minutes)).toISOString();

// A draft built from an id carries no version (kw protocol/update-draft.ts): a stale decision would then
// write over a row another unit changed. Every update and archive of an hour row, a deletion, a
// reject or a log entry in the unit of the ingest, the pass and the purge is built from the row loaded there.
test("every update and archive draft of the ingest, the pass and the purge carries the loaded row's version", async () => {
  const current = await seeded();
  const seen = spyDrafts(current, [
    'tracks.mirrorApply',
    'tracks.applyRangeDeletions',
    'tracks.purgeRemoved',
  ]);
  // Hour 12 holds a second position that the deletion leaves: its row is changed, not emptied.
  const positions = [
    ...Array.from({ length: 30 }, (_, h) => feature(hourStart(h))),
    feature(minutesAfter(12, 40)),
  ];
  await current.post(
    uploadBody(
      uploadWire(1, { payload: upload(...positions, { properties: { timestamp: 'broken' } }) }),
    ),
  );
  await current.post(
    uploadBody(
      uploadWire(2, {
        payload: upload(
          feature(new Date(Date.parse(hourStart(40)) + 1000).toISOString()),
          feature(hourStart(1)),
        ),
      }),
    ),
  );
  await current.post(
    uploadBody(
      uploadWire(3, {
        payload: upload(feature(new Date(Date.parse(hourStart(1)) + 1000).toISOString())),
      }),
    ),
  );
  await current.post(bodyOf(key, deleteRangeWire(4, hourStart(0), minutesAfter(12, 30))));
  await runPass(current.operator);
  await current.post(bodyOf(key, deleteDeviceWire(5)));
  await current.operator.invoke('tracks.purgeRemoved', {});
  const entities = new Set(seen.map((draft) => `${draft.kind} ${draft.entity}`));
  expect(entities).toEqual(
    new Set([
      'update tracks.trackHour',
      'archive tracks.trackHour',
      'update tracks.rangeDeletion',
      'archive tracks.rangeDeletion',
      'update tracks.reject',
      'archive tracks.reject',
      'update tracks.logEntry',
      'archive tracks.logEntry',
      'update tracks.deviceRemoval',
    ]),
  );
  expect(seen.filter((draft) => typeof draft.expectedVersion !== 'number')).toEqual([]);
});
