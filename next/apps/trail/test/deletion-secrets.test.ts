import { findPlaintext } from '@keelwerk/testing';
import { expect, test } from 'vitest';
import { deleteDeviceWire, deleteRangeWire, erasePersonWire } from './support/deletion-message.ts';
import { runPass } from './support/run-pass.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();
const canaries = [
  'CanaryWifiName',
  'canary-device-77',
  '12.3456789',
  '98.7654321',
  '2025-03-04T05',
  '2025-03-04 05',
];
// Overland's own property names, as the phone sends them.
const named = (...entries: [string, string][]) => Object.fromEntries(entries);
const canaryUpload = upload(
  feature(
    '2025-03-04T05:06:07Z',
    named(['wifi', 'CanaryWifiName'], ['unique_id', 'canary-device-77']),
    [98.7654321, 12.3456789],
  ),
  feature('broken', { wifi: 'CanaryWifiName' }, [98.7654321, 12.3456789]),
);

test('the canaries of an upload, a deletion of range, the pass, a removal, the purge and an erasure request are in no table, event, log line or answer, and no event of the new rows holds a sealed member', async () => {
  const current = await seeded();
  const answers: string[] = [];
  const post = async (body: string) => answers.push(await (await current.post(body)).text());
  const clean = async () => {
    expect(findPlaintext(await current.dump(), canaries)).toEqual([]);
    expect(findPlaintext(JSON.stringify(current.lines) + answers.join(), canaries)).toEqual([]);
  };
  await post(
    uploadBody(uploadWire(1, { payload: canaryUpload, receivedAt: '2025-03-04T06:00:00.000Z' })),
  );
  await clean();
  await post(
    bodyOf(key, deleteRangeWire(2, '2025-03-04T05:00:00.000Z', '2025-03-04T05:30:00.000Z')),
  );
  await clean();
  await runPass(current.operator);
  await clean();
  await post(bodyOf(key, deleteDeviceWire(3)));
  await post(bodyOf(key, erasePersonWire(4)));
  for (let remaining = true; remaining; ) {
    remaining = (
      (await current.operator.invoke('tracks.purgeRemoved', {})) as { remaining: boolean }
    ).remaining;
  }
  await clean();
  const rows = JSON.stringify(
    [
      ...(await current.rows('tracks.trackHour')),
      ...(await current.rows('tracks.reject')),
      ...(await current.rows('tracks.logEntry')),
      ...(await current.rows('tracks.rangeDeletion')),
    ],
    (_name, value) => (typeof value === 'bigint' ? String(value) : value),
  );
  expect(rows).not.toMatch(/Canary|canary|2025-03-04/);
  const events = await current.query(
    "select stream_type, data::text as data, before::text as before from trail.kw_events where stream_type in ('tracks.trackHour', 'tracks.reject', 'tracks.logEntry', 'tracks.rangeDeletion')",
  );
  expect(events.some((event) => event.stream_type === 'tracks.rangeDeletion')).toBe(true);
  for (const event of events) {
    expect(`${event.data} ${event.before}`).not.toMatch(
      /"(content|hour|record|counts|receivedAt|rangeFrom|rangeTo)"/,
    );
  }
});
