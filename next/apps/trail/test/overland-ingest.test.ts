import { describe, expect, test } from 'vitest';
import { at, receiptFor } from './support/mirror-checks.ts';
import { unreadableBodies } from './support/overland-fixtures.ts';
import { feature, smallUpload as small, upload, useSeededShadow } from './support/upload-kit.ts';
import {
  deviceIdOf,
  outboxIdOf,
  personId,
  sha256Of,
  uploadBody,
  uploadWire,
} from './support/upload-message.ts';

const { started, seeded } = useSeededShadow();
const okAnswer = sha256Of('{"result":"ok"}');

describe('exactly once', () => {
  test('a replay signed anew is a duplicate with the recorded code and digest, and writes nothing', async () => {
    const current = await seeded();
    const first = uploadWire(1, { payload: small });
    expect(await (await current.post(uploadBody(first))).json()).toEqual(
      receiptFor(first, 'applied', 'ok', okAnswer),
    );
    const [delivery] = await current.rows('tracks.mirrorDelivery');
    expect(delivery).toMatchObject({
      id: outboxIdOf(1),
      kind: 'ingest',
      outcome: 'applied',
      code: 'ok',
      answerSha256: okAnswer,
    });
    const unchanged = await current.watch();
    const again = { ...first, sentAt: at(-30_000) };
    expect(await (await current.post(uploadBody(again))).json()).toEqual(
      receiptFor(again, 'duplicate', 'ok', okAnswer),
    );
    await unchanged();
  });

  test('the same outbox id under another validly signed body is a duplicate and the hours stay', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: small })));
    const hours = await current.rows('tracks.trackHour');
    const other = uploadWire(1, { payload: upload(feature('2026-11-30T09:00:00Z')) });
    expect(await (await current.post(uploadBody(other))).json()).toEqual(
      receiptFor(other, 'duplicate', 'ok', okAnswer),
    );
    expect(await current.rows('tracks.trackHour')).toEqual(hours);
  });

  test('an upload still running when its sender sends again ends as one set of rows and a duplicate', async () => {
    const current = await seeded();
    const first = uploadWire(1, { payload: small });
    const second = { ...first, sentAt: at(-30_000) };
    const answers = await Promise.all([
      current.post(uploadBody(first)),
      current.post(uploadBody(second)),
    ]);
    const outcomes = await Promise.all(
      answers.map(async (answer) => ((await answer.json()) as { outcome: string }).outcome),
    );
    expect(outcomes.sort()).toEqual(['applied', 'duplicate']);
    expect(await current.rows('tracks.trackHour')).toHaveLength(1);
    expect(await current.rows('tracks.logEntry')).toHaveLength(1);
    expect(await current.rows('tracks.reject')).toHaveLength(1);
  });

  test('one upload under two outbox ids stores nothing new the second time, and every location record is a duplicate', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: small })));
    const hours = await current.rows('tracks.trackHour');
    const again = uploadWire(2, { payload: small });
    expect(await (await current.post(uploadBody(again))).json()).toMatchObject({
      outcome: 'applied',
      code: 'ok',
    });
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

describe('what is not taken in yet', () => {
  test('an unknown device is deferred and nothing is written; after its import the resend applies', async () => {
    const current = await started();
    await current.operator.invoke('people.importPerson', {
      personId: personId as never,
      timeZone: 'UTC',
    });
    await current.markSeeded();
    const unchanged = await current.watch();
    const wire = uploadWire(1, { payload: small });
    expect(await (await current.post(uploadBody(wire))).json()).toEqual(
      receiptFor(wire, 'deferred', 'device_unknown'),
    );
    await unchanged();
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(1) as never,
      personId: personId as never,
      app: 'overland',
    });
    const resend = { ...wire, sentAt: at(-30_000) };
    expect(await (await current.post(uploadBody(resend))).json()).toEqual(
      receiptFor(resend, 'applied', 'ok', okAnswer),
    );
  });

  test('a body that is no upload is refused as unreadable and nothing is written; the resend of a fixed one applies', async () => {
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
      const wire = uploadWire(1, { payload });
      expect(await (await current.post(uploadBody(wire))).json(), payload.slice(0, 20)).toEqual(
        receiptFor(wire, 'refused', 'payload_unreadable'),
      );
    }
    await unchanged();
    const fixed = uploadWire(1, { payload: upload(...records.slice(0, 5000)) });
    expect(await (await current.post(uploadBody(fixed))).json()).toEqual(
      receiptFor(fixed, 'applied', 'ok', okAnswer),
    );
  });

  test('a device of another person, or of another app, is refused as a mismatch and nothing is written', async () => {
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
      const wire = uploadWire(1, { payload: small, deviceId });
      expect(await (await current.post(uploadBody(wire))).json(), deviceId).toEqual(
        receiptFor(wire, 'refused', 'device_mismatch'),
      );
    }
    await unchanged();
  });
});

describe('the pending preset', () => {
  test('goes out with one answer and is cleared in the same unit; the next answer is without it', async () => {
    const current = await seeded({ pendingPreset: 'balanced' });
    const first = uploadWire(1, { payload: small });
    const answer = (await (await current.post(uploadBody(first))).json()) as {
      answerSha256: string;
    };
    expect(answer.answerSha256).not.toBe(okAnswer);
    expect((await current.rows('devices.device')).map((row) => row.pendingPreset)).toEqual([
      undefined,
    ]);
    const second = uploadWire(2, { payload: upload(feature('2026-11-30T11:30:00Z')) });
    expect(await (await current.post(uploadBody(second))).json()).toEqual(
      receiptFor(second, 'applied', 'ok', okAnswer),
    );
  });
});
