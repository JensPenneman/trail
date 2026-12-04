import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { largestUpload, mostRecordsUpload } from './support/large-uploads.ts';
import { uploadFixtures } from './support/overland-fixtures.ts';
import { withSortedFreeMembers } from './support/sorted-free-members.ts';
import { startShadow } from './support/start-shadow.ts';
import { deviceIdOf, ingest, personId, sha256Of } from './support/upload-kit.ts';

let shadow: Awaited<ReturnType<typeof startShadow>>;
beforeAll(async () => {
  shadow = await startShadow();
  await shadow.operator.invoke('people.importPerson', {
    personId: personId as never,
    timeZone: 'UTC',
  });
});
afterAll(() => shadow.runtime.stop());

const largeUploads: Record<string, () => string> = {
  mostRecords: mostRecordsUpload,
  largest: largestUpload,
};

describe("production's own reader, database and answers, run on made-up uploads (overland-fixtures.json)", () => {
  uploadFixtures.forEach((fixture, index) => {
    test(fixture.name, async () => {
      const deviceId = deviceIdOf(index + 1);
      const preset = fixture.steps[0]?.pendingPreset;
      await shadow.operator.invoke('devices.importDevice', {
        deviceId: deviceId as never,
        personId: personId as never,
        app: 'overland',
        ...(preset === undefined ? {} : { pendingPreset: preset as never }),
      });
      for (const [step, expected] of fixture.steps.entries()) {
        const payload =
          'payload' in expected ? expected.payload : (largeUploads[fixture.large ?? '']?.() ?? '');
        const known = new Set((await shadow.rows('tracks.logEntry')).map((row) => row.id));
        const { answer } = await ingest(shadow, payload, {
          receivedAt: expected.receivedAt,
          deviceId,
        });
        expect(answer, `step ${step}`).toBe(expected.answer);
        const entries = (await shadow.rows('tracks.logEntry')).filter((row) => !known.has(row.id));
        expect(entries, `entries of step ${step}`).toHaveLength(1);
        expect(JSON.parse(String(entries[0]?.counts)), `counts of step ${step}`).toEqual(
          expected.counts,
        );
      }
      const rejects = (await shadow.rows('tracks.reject'))
        .filter((row) => row.deviceId === deviceId)
        .map((row) => ({ reason: row.reason, record: JSON.parse(String(row.record)) }));
      const expectedRejects = fixture.steps.flatMap((step) => step.rejects);
      expect(rejects).toHaveLength(expectedRejects.length);
      for (const reject of expectedRejects) expect(rejects).toContainEqual(reject);
      const hours = Object.fromEntries(
        (await shadow.rows('tracks.trackHour'))
          .filter((row) => row.deviceId === deviceId)
          .map((row) => [row.hour, String(row.content)]),
      );
      expect(Object.keys(hours).sort()).toEqual(Object.keys(fixture.hours).sort());
      for (const [hour, expected] of Object.entries(fixture.hours)) {
        // A large upload is held against the digest of what production's reader made of it, a small one record for record.
        if (typeof expected === 'string')
          expect(sha256Of(String(hours[hour])), hour).toBe(expected);
        else
          expect(hours[hour], hour).toBe(
            JSON.stringify(withSortedFreeMembers(expected as Record<string, unknown>)),
          );
      }
    });
  });
});
