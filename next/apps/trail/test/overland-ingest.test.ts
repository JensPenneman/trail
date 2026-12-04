import { describe, expect, test } from 'vitest';
import { unreadableBodies } from './support/overland-fixtures.ts';
import {
  deviceIdOf,
  feature,
  ingest,
  okAnswer,
  personId,
  smallUpload as small,
  upload,
  useSeededShadow,
} from './support/upload-kit.ts';

const { started, seeded } = useSeededShadow();
const refusedWith = (reason: string) =>
  expect.objectContaining({ code: 'tracks.upload_refused', details: { reason } });

describe('taking in an upload', () => {
  test('answers the text the phone gets, and stores the hour, the reject and the log entry', async () => {
    const current = await seeded();
    expect(await ingest(current, small)).toEqual({ answer: okAnswer });
    expect(await current.rows('tracks.trackHour')).toHaveLength(1);
    expect(await current.rows('tracks.reject')).toHaveLength(1);
    expect(await current.rows('tracks.logEntry')).toHaveLength(1);
  });

  test('the same upload again stores nothing new, and every location record is a duplicate', async () => {
    const current = await seeded();
    await ingest(current, small);
    const hours = await current.rows('tracks.trackHour');
    expect(await ingest(current, small)).toEqual({ answer: okAnswer });
    expect(await current.rows('tracks.trackHour')).toEqual(hours);
    const counts = (await current.rows('tracks.logEntry')).map((row) =>
      JSON.parse(String(row.counts)),
    );
    expect(counts).toContainEqual({
      records: 3,
      locations: 0,
      duplicates: 2,
      visits: 0,
      trips: 0,
      events: 0,
      rejected: 1,
    });
  });
});

describe('what is refused, with nothing written', () => {
  test('an unknown device', async () => {
    const current = await started();
    await current.operator.invoke('people.importPerson', {
      personId: personId as never,
      timeZone: 'UTC',
    });
    const unchanged = await current.watch();
    await expect(ingest(current, small)).rejects.toEqual(refusedWith('device_unknown'));
    await unchanged();
  });

  test('a body that is no upload; the fixed one is then taken in', async () => {
    const current = await seeded();
    const unchanged = await current.watch();
    const records = Array.from({ length: 5001 }, (_, index) =>
      feature(new Date(Date.UTC(2026, 10, 30, 10, 0, 0) + index * 1000).toISOString()),
    );
    for (const payload of [
      'not json at all',
      '{"records":[]}',
      '[]',
      'null',
      '{"locations":"x"}',
      ...unreadableBodies,
      upload(...records),
    ]) {
      await expect(ingest(current, payload), payload.slice(0, 20)).rejects.toEqual(
        refusedWith('payload_unreadable'),
      );
    }
    await unchanged();
    expect(await ingest(current, upload(...records.slice(0, 5000)))).toEqual({ answer: okAnswer });
  });

  test('a device of another person, or of another app', async () => {
    const current = await seeded();
    const other = '01900000-0000-7000-8000-000000000002';
    await current.operator.invoke('people.importPerson', {
      personId: other as never,
      timeZone: 'UTC',
    });
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: other as never,
      app: 'overland',
    });
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(3) as never,
      personId: personId as never,
      app: 'owntracks',
    });
    const unchanged = await current.watch();
    for (const deviceId of [deviceIdOf(2), deviceIdOf(3)]) {
      await expect(ingest(current, small, { deviceId }), deviceId).rejects.toEqual(
        refusedWith('device_mismatch'),
      );
    }
    await unchanged();
  });
});

describe('the pending preset', () => {
  test('goes out with one answer and is cleared in the same unit; the next answer is without it', async () => {
    const current = await seeded({ pendingPreset: 'balanced' });
    const first = await ingest(current, small);
    expect(first.answer).not.toBe(okAnswer);
    expect((await current.rows('devices.device')).map((row) => row.pendingPreset)).toEqual([
      undefined,
    ]);
    expect(await ingest(current, upload(feature('2026-11-30T11:30:00Z')))).toEqual({
      answer: okAnswer,
    });
  });
});
