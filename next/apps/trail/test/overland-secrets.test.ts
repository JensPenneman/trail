import { findPlaintext } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { receiptFor } from './support/mirror-checks.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();

describe('what the shadow keeps secret', () => {
  const canaries = [
    'CanaryWifiName',
    'canary-device-77',
    '12.3456789',
    '98.7654321',
    '2025-03-04T05',
    '2025-03-04 05',
  ];
  const canaryPlace = [98.7654321, 12.3456789];
  // Overland's own property names, as the phone sends them.
  const named = (...entries: [string, string][]) => Object.fromEntries(entries);
  const secretUpload = upload(
    feature(
      '2025-03-04T05:06:07Z',
      named(['wifi', 'CanaryWifiName'], ['unique_id', 'canary-device-77']),
      canaryPlace,
    ),
    feature(
      'broken',
      named(['wifi', 'CanaryWifiName'], ['device_id', 'canary-device-77']),
      canaryPlace,
    ),
  );

  test('the canaries of an upload are in no table, event, log line or answer', async () => {
    const current = await seeded();
    const answer = await current.post(
      uploadBody(uploadWire(1, { payload: secretUpload, receivedAt: '2025-03-04T06:00:00.000Z' })),
    );
    const body = await answer.text();
    expect(body).toContain('"applied"');
    expect(findPlaintext(await current.dump(), canaries)).toEqual([]);
    expect(findPlaintext(JSON.stringify(current.lines) + body, canaries)).toEqual([]);
    // The rows hold them, opened: the test finds them where the kernel opens them.
    expect(JSON.stringify(await current.rows('tracks.trackHour'))).toContain('CanaryWifiName');
  });

  test('no event of an hour, a reject or a log entry, created or updated, holds the sealed members', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: secretUpload })));
    await current.post(
      uploadBody(
        uploadWire(2, { payload: upload(feature('2025-03-04T05:06:08Z'), feature('broken')) }),
      ),
    );
    const events = await current.query(
      "select stream_type, name, data::text as data, before::text as before from trail.kw_events where stream_type in ('tracks.trackHour', 'tracks.reject', 'tracks.logEntry')",
    );
    expect(events.map((event) => `${event.stream_type} ${event.name}`).sort()).toEqual([
      'tracks.logEntry created',
      'tracks.logEntry created',
      'tracks.reject created',
      'tracks.reject created',
      'tracks.trackHour changed',
      'tracks.trackHour created',
    ]);
    for (const event of events) {
      expect(`${event.data} ${event.before}`).not.toMatch(
        /"(content|hour|record|counts|receivedAt)"/,
      );
    }
  });

  test('a body whose parse error would quote a canary is refused, and the canary is in no log line or answer', async () => {
    const current = await seeded();
    const wire = uploadWire(1, { payload: '{"locations":[CanaryQuote]}' });
    const answer = await current.post(uploadBody(wire));
    const body = await answer.text();
    expect(JSON.parse(body)).toEqual(receiptFor(wire, 'refused', 'payload_unreadable'));
    expect(JSON.stringify(current.lines) + body).not.toContain('CanaryQuote');
  });
});
