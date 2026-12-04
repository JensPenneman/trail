import { findPlaintext } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { feature, ingest, upload, useSeededShadow } from './support/upload-kit.ts';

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
    const { answer } = await ingest(current, secretUpload, {
      receivedAt: '2025-03-04T06:00:00.000Z',
    });
    const body = JSON.stringify(answer);
    expect(answer).toBe('{"result":"ok"}');
    expect(findPlaintext(await current.dump(), canaries)).toEqual([]);
    expect(findPlaintext(JSON.stringify(current.lines) + body, canaries)).toEqual([]);
    // The rows hold them, opened: the test finds them where the kernel opens them.
    expect(JSON.stringify(await current.rows('tracks.trackHour'))).toContain('CanaryWifiName');
  });

  test('no event of an hour, a reject or a log entry, created or updated, holds the sealed members', async () => {
    const current = await seeded();
    await ingest(current, secretUpload);
    await ingest(current, upload(feature('2025-03-04T05:06:08Z'), feature('broken')));
    const events = await current.query(
      "select stream_type, name, data::text as data, before::text as before from trail.kw_events where stream_type in ('tracks.trackHour', 'tracks.reject', 'tracks.logEntry')",
    );
    expect(events.map((event) => `${event.stream_type} ${event.name}`).sort()).toEqual([
      'tracks.logEntry created',
      'tracks.logEntry created',
      'tracks.logEntry uploaded',
      'tracks.logEntry uploaded',
      'tracks.reject created',
      'tracks.reject created',
      'tracks.trackHour changed',
      'tracks.trackHour created',
    ]);
    for (const event of events) {
      expect(`${event.data} ${event.before}`).not.toMatch(
        /"(content|hour|record|counts|receivedAt|positions)"/,
      );
      // The span of an upload's times is sealed, and no time of it is in the event's plain data.
      if (event.name === 'uploaded') expect(event.data).not.toMatch(/2025-03-04/);
    }
  });

  test('a body whose parse error would quote a canary is refused, and the canary is in no log line or answer', async () => {
    const current = await seeded();
    const refusal = await ingest(current, '{"locations":[CanaryQuote]}').catch(
      (error: unknown) => error,
    );
    expect(refusal).toMatchObject({ code: 'tracks.upload_refused' });
    expect(JSON.stringify(current.lines) + JSON.stringify(refusal)).not.toContain('CanaryQuote');
  });
});
