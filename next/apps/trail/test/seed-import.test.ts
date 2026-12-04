import { afterEach, describe, expect, test } from 'vitest';
import { exportLines, importInto, uploadRows } from './support/import-export.ts';
import { type Shadow, startShadow } from './support/start-shadow.ts';
import { asFloat4, storedBy } from './support/stored-by-path.ts';
import { ingest } from './support/upload-kit.ts';

const running: Shadow[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((shadow) => shadow.runtime.stop()));
});
const started = async () => {
  const shadow = await startShadow();
  running.push(shadow);
  return shadow;
};
const parsed = exportLines.map((line) => JSON.parse(line) as Record<string, unknown>);
const ofKind = (kind: string) => parsed.filter((line) => line.line === kind);

/** The tenant as the upload path makes it: the people and devices of the export, then every upload of its devices. */
async function live() {
  const shadow = await started();
  for (const { personId, timeZone } of ofKind('person')) {
    await shadow.operator.invoke('people.importPerson', { personId, timeZone } as never);
  }
  for (const { personId, deviceId, app, pendingPreset } of ofKind('device') as Record<
    string,
    string | null
  >[]) {
    await shadow.operator.invoke('devices.importDevice', {
      personId,
      deviceId,
      app,
      ...(pendingPreset === null ? {} : { pendingPreset }),
    } as never);
  }
  for (const { personId, deviceId, payload, receivedAt } of uploadRows) {
    await ingest(shadow, payload, { personId, deviceId, receivedAt });
  }
  return shadow;
}

describe('the seed import against a made-up export', () => {
  test('after the import the tenant holds what the upload path holds for the same uploads: keys, content with its extras, rejects, log entries', async () => {
    const imported = await started();
    const answer = await importInto(imported, [], exportLines);
    expect(answer).toMatchObject({ code: 0, printed: [{ imported: true }] });
    const [seed, uploaded] = [await storedBy(imported), await storedBy(await live(), asFloat4)];
    expect(Object.keys(seed.hours).length).toBeGreaterThan(5);
    // what the upload path does not record of an upload (the app, how long it took, who sent it) the export carries
    const sevenCounts = (log: unknown[]) => [
      ...log.slice(0, 2),
      JSON.stringify(
        Object.fromEntries(
          Object.entries(JSON.parse(String(log[2]))).filter(
            ([name]) => !['source', 'durationMs', 'userAgent'].includes(name),
          ),
        ),
      ),
    ];
    expect({ ...seed, logs: seed.logs.map(sevenCounts) }).toEqual(uploaded);
  });

  test('the import records itself last, equal to the export', async () => {
    const shadow = await started();
    const { modeOverride, ...end } = (ofKind('end')[0] as { counts: Record<string, number> })
      .counts;
    await importInto(shadow, [], exportLines);
    expect(await shadow.operator.invoke('processing.status', {})).toMatchObject({
      modeOverrides: modeOverride,
    });
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      recordedAt: Temporal.Instant.from('2025-03-01T12:00:00.000Z'),
      recordedCounts: end,
      persons: end.person,
      devices: end.device,
      rejects: end.reject,
      logEntries: end.log,
    });
  });
});
