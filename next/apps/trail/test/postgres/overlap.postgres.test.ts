import { expect, test } from 'vitest';
import { deleteRangeWire } from '../support/deletion-message.ts';
import { holdAfterFirstRead, meeting } from '../support/hold-units.ts';
import { at, receiptFor } from '../support/mirror-checks.ts';
import { range } from '../support/mixed-upload.ts';
import { bodyOf } from '../support/sign-message.ts';
import { key } from '../support/start-shadow.ts';
import { smallUpload } from '../support/upload-kit.ts';
import { uploadBody, uploadWire } from '../support/upload-message.ts';
import { useRealShadow } from './real-shadow.ts';

const seeded = useRealShadow();
const outcomeOf = async (answer: Response) =>
  ((await answer.json()) as { outcome: string }).outcome;

// Both units read the hour rows and then wait for each other, so both pass step 5 before either
// commits. The second to write fails on the delivery row's key, rolls back whole and is run again by
// the kernel, which finds the first one's delivery row: its answer is duplicate.
test('two copies of one upload that overlap end as one set of rows, one applied and one duplicate', async () => {
  const current = await seeded();
  holdAfterFirstRead(current.runtime.adapter, 'tracks.trackHour', meeting(2));
  const first = uploadWire(1, { payload: smallUpload });
  const second = { ...first, sentAt: at(-30_000) };
  const answers = await Promise.all([first, second].map((wire) => current.post(uploadBody(wire))));
  expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
  expect((await Promise.all(answers.map(outcomeOf))).sort()).toEqual(['applied', 'duplicate']);
  expect(await current.rows('tracks.trackHour')).toHaveLength(1);
  expect(await current.rows('tracks.logEntry')).toHaveLength(1);
  expect(await current.rows('tracks.reject')).toHaveLength(1);
  expect(await current.rows('tracks.mirrorDelivery')).toHaveLength(1);
  const repeat = { ...first, sentAt: at(-10_000) };
  expect(await outcomeOf(await current.post(uploadBody(repeat)))).toBe('duplicate');
});

test("two deletions of one device that overlap take the numbers 1 and 2: the second fails on the device's number and is run again", async () => {
  const current = await seeded();
  holdAfterFirstRead(current.runtime.adapter, 'tracks.rangeDeletion', meeting(2));
  const wires = [1, 2].map((n) => deleteRangeWire(n, range.from, range.to));
  const answers = await Promise.all(wires.map((wire) => current.post(bodyOf(key, wire))));
  for (const [index, answer] of answers.entries()) {
    expect(await answer.json()).toEqual(
      receiptFor(wires[index] as (typeof wires)[number], 'applied', 'deletion_recorded'),
    );
  }
  expect((await current.rows('tracks.rangeDeletion')).map((row) => row.n).sort()).toEqual([1, 2]);
  expect(await current.rows('tracks.mirrorDelivery')).toHaveLength(2);
});
