import { afterEach, describe, expect, test } from 'vitest';
import { exportLines, importInto, uploadRows } from './support/import-export.ts';
import { at, receiptFor } from './support/mirror-checks.ts';
import { type Shadow, startShadow } from './support/start-shadow.ts';
import { asFloat4, okDigest, storedBy, wireOfRow } from './support/stored-by-path.ts';
import { feature, upload } from './support/upload-kit.ts';
import { outboxIdOf, uploadBody, uploadWire } from './support/upload-message.ts';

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

/** The shadow as the live path makes it: the people and devices of the export, the seed marked, then every ingest message of production's queue. */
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
  await shadow.markSeeded();
  for (const row of uploadRows.filter((message) => message.kind === 'ingest')) {
    const wire = wireOfRow(row);
    expect(await (await shadow.post(uploadBody(wire))).json()).toMatchObject({
      outcome: 'applied',
    });
  }
  return shadow;
}

describe("the seed import against production's own export (made by tools/compare/export.sql on production's database)", () => {
  test('after the import the shadow holds what the live path holds for the same uploads: keys, marks, content with its extras, rejects, log entries', async () => {
    const imported = await started();
    const answer = await importInto(imported, [], exportLines);
    expect(answer).toMatchObject({ code: 0, printed: [{ imported: true }] });
    const [seed, uploaded] = [await storedBy(imported), await storedBy(await live(), asFloat4)];
    expect(Object.keys(seed.hours).length).toBeGreaterThan(5);
    expect(seed).toEqual(uploaded);
  });

  test('the import records itself last, equal to the export; deliveries are answered seeded and the shadow stays unseeded until --mark', async () => {
    const shadow = await started();
    const end = ofKind('end')[0]?.counts as Record<string, number>;
    await importInto(shadow, [], exportLines);
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      seeded: false,
      recordedAt: Temporal.Instant.from('2025-03-01T12:00:00.000Z'),
      recordedCounts: end,
      persons: end.person,
      devices: end.device,
      rejects: end.reject,
      logEntries: end.log,
      deliveries: end.outbox,
    });
    const deliveries = await shadow.rows('tracks.mirrorDelivery');
    expect(
      deliveries.map((row) => [row.id, row.kind, row.outcome, row.code, row.answerSha256]).sort(),
    ).toEqual(
      ofKind('outbox')
        .map((line) => [line.outboxId, line.kind, 'seeded', 'seeded', ''])
        .sort(),
    );
    const later = uploadWire(900, {
      payload: upload(feature('2025-03-01T13:00:00Z')),
      deviceId: String(ofKind('device')[1]?.deviceId),
    });
    const wire = {
      ...later,
      outboxId: outboxIdOf(900),
      personId: String(ofKind('person')[0]?.personId),
    };
    expect(await (await shadow.post(uploadBody(wire))).json()).toEqual(
      receiptFor(wire, 'deferred', 'not_seeded'),
    );
    const first = wireOfRow(uploadRows[0] ?? {});
    expect(await (await shadow.post(uploadBody(first))).json()).toEqual(
      receiptFor(first, 'seeded', 'seeded'),
    );
    expect((await importInto(shadow, ['--mark'], [])).code).toBe(0);
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      seeded: true,
      seededSnapshotAt: Temporal.Instant.from('2025-03-01T12:00:00.000Z'),
    });
    // the later attempts are signed anew, as production does
    const again = { ...first, sentAt: at(-30_000) };
    expect(await (await shadow.post(uploadBody(again))).json()).toEqual(
      receiptFor(again, 'seeded', 'seeded'),
    );
    const retried = { ...wire, sentAt: at(-30_000) };
    expect(await (await shadow.post(uploadBody(retried))).json()).toEqual(
      receiptFor(retried, 'applied', 'ok', okDigest),
    );
  });
});
