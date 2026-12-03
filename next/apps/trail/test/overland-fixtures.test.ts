import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { largestUpload, mostRecordsUpload } from './support/large-uploads.ts';
import { receiptFor } from './support/mirror-checks.ts';
import { uploadFixtures } from './support/overland-fixtures.ts';
import { withSortedFreeMembers } from './support/sorted-free-members.ts';
import { startShadow } from './support/start-shadow.ts';
import {
  deviceIdOf,
  personId,
  sha256Of,
  uploadBody,
  uploadWire,
} from './support/upload-message.ts';

let shadow: Awaited<ReturnType<typeof startShadow>>;
beforeAll(async () => {
  shadow = await startShadow();
  await shadow.operator.invoke('people.importPerson', {
    personId: personId as never,
    timeZone: 'UTC',
  });
  await shadow.markSeeded();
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
        const wire = uploadWire(index * 10 + step + 1, {
          payload,
          receivedAt: expected.receivedAt,
          deviceId,
          logId: index * 10 + step + 1,
        });
        const answer = await (await shadow.post(uploadBody(wire))).json();
        expect(answer, `step ${step}`).toEqual(
          receiptFor(wire, 'applied', 'ok', sha256Of(expected.answer)),
        );
        const [entry] = (await shadow.rows('tracks.logEntry')).filter(
          (row) => row.sourceLogId === BigInt(wire.productionLogId ?? 0),
        );
        expect(JSON.parse(String(entry?.counts)), `counts of step ${step}`).toEqual(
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
