import { pageSize } from '@trail-next/module-tracks/page-size';
import { expect, test } from 'vitest';
import { deleteRangeWire } from '../support/deletion-message.ts';
import { receiptFor } from '../support/mirror-checks.ts';
import { runPass } from '../support/run-pass.ts';
import { bodyOf } from '../support/sign-message.ts';
import { key } from '../support/start-shadow.ts';
import { feature, upload } from '../support/upload-kit.ts';
import { uploadBody, uploadWire } from '../support/upload-message.ts';
import { useRealShadow } from './real-shadow.ts';

const seeded = useRealShadow();
const start = Date.UTC(2026, 10, 30, 10, 0, 0);
const deletions = pageSize + 1;
const iso = (ms: number) => new Date(ms).toISOString();

// The page by key of the note's 3.7, proven first on a real server: the rows after the last id of the
// page before, sorted by id, in a command's load. One deletion more than a page holds makes two pages; each
// hides one position of the hour, so a page that is missed leaves a position behind.
test('a device with one more pending deletion than a page holds is read in two keyset pages, by an upload and by the pass', async () => {
  const current = await seeded();
  const positions = Array.from({ length: deletions }, (_, index) =>
    feature(iso(start + index * 1000)),
  );
  await current.post(uploadBody(uploadWire(1, { payload: upload(...positions) })));
  for (let index = 0; index < deletions; index += 1) {
    const from = start + index * 1000;
    const wire = deleteRangeWire(index + 2, iso(from), iso(from + 1000));
    expect(await (await current.post(bodyOf(key, wire))).json()).toEqual(
      receiptFor(wire, 'applied', 'deletion_recorded'),
    );
  }
  await current.post(
    uploadBody(uploadWire(1100, { payload: upload(feature(iso(start + 2_000_000))) })),
  );
  const [row] = await current.rows('tracks.trackHour');
  const content = JSON.parse(String(row?.content)) as { mark: number; positions: unknown[] };
  expect(content).toMatchObject({
    mark: deletions,
    positions: [{ recordedAt: iso(start + 2_000_000) }],
  });
  await runPass(current.operator);
  expect(
    (await current.rows('tracks.rangeDeletion')).every((deletion) => deletion.done === true),
  ).toBe(true);
  expect(await current.operator.invoke('tracks.mirrorDuties', {})).toMatchObject({
    rangeDeletionsWaiting: 0,
  });
});
