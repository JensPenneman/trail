import { deviceTag } from '@trail-next/module-tracks/device-tag';
import { describe, expect, test } from 'vitest';
import { lineForms, lineOk } from '../ops/report-forms.ts';
import { compareDay, position, seedHours } from './support/compare-kit.ts';
import { deleteDeviceWire } from './support/deletion-message.ts';
import {
  appended,
  device,
  exampleStream,
  type Line,
  line,
  report,
  textOf,
} from './support/report-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { deviceLine, directoryOf, personLine, personOf, syncInto } from './support/sync-kit.ts';
import { feature, upload } from './support/upload-kit.ts';
import { deviceIdOf, personId, uploadBody, uploadWire } from './support/upload-message.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const day = '2025-03-01';
const kinds = (lines: Line[]) => lines.map((one) => one.line);

/** A shadow that holds the device with a position on the day of the stream, an upload under log id 4711, and the canaries of the privacy case. */
async function shadowOf() {
  const shadow = await started();
  await seedHours(shadow, {
    1: { [`${day}T08`]: { positions: [position(`${day}T08:15:02.000Z`, 47.1234567)] } },
  });
  return shadow;
}

describe('mode report', () => {
  test("prints the input bytes unchanged and then the shadow's lines only, while the runtime logs", async () => {
    const shadow = await shadowOf();
    const input = exampleStream();
    const texts = input.map(textOf);
    // Valid lines that a parse and a serialisation would spell differently: the echo is the bytes.
    expect(texts.every((text) => JSON.stringify(JSON.parse(text)) !== text)).toBe(true);
    const { code, printed } = await report(shadow, input);
    expect(code).toBe(0);
    expect(printed.slice(0, input.length)).toEqual(texts);
    const lines = appended(printed, input.length);
    expect(kinds(lines)).toEqual(['s.head', 's.devices', 's.day', 's.day', 's.log', 's.end']);
    expect(lines.every((one) => String(one.line) in lineForms)).toBe(true);
    // The runtime logged (its logger is not the output) and none of it is in what was printed.
    expect(shadow.lines.length).toBeGreaterThan(0);
    expect(printed.slice(input.length).every((text) => text.startsWith('{"line":"s.'))).toBe(true);
  });

  test('answers each p.day by its tag and day, never by a device id, with what the shadow holds of that day', async () => {
    const shadow = await shadowOf();
    const input = exampleStream();
    const { printed } = await report(shadow, input);
    const [head, devices, first, second, logs, end] = appended(printed, input.length);
    const mine = await compareDay(shadow, 1, day, '2026-12-12T02:10:07.412Z');
    expect(first).toEqual({
      line: 's.day',
      tag: device.tag,
      day,
      state: 'live',
      ahead: false,
      ...mine.kinds,
    });
    expect(second).toMatchObject({ tag: device.tag, day: '2025-03-02', state: 'live' });
    expect(first?.positions).toMatchObject({ n: 1 });
    // The person of the pending erasure production names is named by the same tag.
    const erasure = input.find((one) => one.line === 'p.erasure');
    expect(devices).toEqual({
      line: 's.devices',
      devices: [
        { tag: deviceTag(device.id), personTag: erasure?.personTag, removalWaiting: false },
      ],
    });
    expect(head).toMatchObject({ seeded: true, sync: null });
    expect(end).toEqual({ line: 's.end', counts: { day: 2, log: 1 } });
    expect(logs).toEqual({
      line: 's.log',
      entries: [
        { sourceLogId: 4711, counts: null },
        { sourceLogId: 4712, counts: null },
      ],
    });
    const own = JSON.stringify([head, devices, first, second, logs, end]);
    expect(own).not.toContain(device.id);
    expect(own).not.toContain(personId);
  });

  test('shows a removed device as removed, and the duties it still owes with the age of the oldest in seconds', async () => {
    const shadow = await shadowOf();
    await shadow.post(bodyOf(key, deleteDeviceWire(1)));
    const input = exampleStream();
    // The snapshot is the moment the device was removed: a change at it counts as ahead.
    input[0] = line('p.head', { snapshotAt: '2026-11-30T12:02:00.000Z' });
    const { printed } = await report(shadow, input, '2026-11-30T12:03:30.000Z');
    const [head, devices, first] = appended(printed, input.length);
    expect(first).toMatchObject({ state: 'removed', ahead: true });
    expect(devices).toEqual({ line: 's.devices', devices: [] });
    expect(head?.duties).toMatchObject({
      destructions: { waiting: 1, oldestAgeS: 90 },
      erasures: { waiting: 0, oldestAgeS: null },
    });
  });

  test('puts the log ids of p.ingest and p.lost in batches of at most 168, each id once, and answers the counts the shadow holds', async () => {
    const shadow = await shadowOf();
    await shadow.post(
      uploadBody(uploadWire(1, { payload: upload(feature('2026-11-30T10:00:00Z')), logId: 150 })),
    );
    const ids = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, index) => from + index);
    const ingest = ids(1, 200).map((logId) => line('p.ingest', { seq: logId, logId }));
    const lost = ids(150, 300).map((logId) => line('p.lost', { logId }));
    const input = [
      line('p.head'),
      ...ingest,
      ...lost,
      line('p.end', {
        counts: { device: 0, pending: 0, erasure: 0, day: 0, ingest: 200, gap: 0, lost: 151 },
      }),
    ];
    const { code, printed } = await report(shadow, input);
    expect(code).toBe(0);
    const batches = appended(printed, input.length).filter((one) => one.line === 's.log');
    const answered = batches.map((one) =>
      (one.entries as { sourceLogId: number }[]).map((entry) => entry.sourceLogId),
    );
    expect(answered.map((batch) => batch.length)).toEqual([168, 132]);
    expect(answered.flat()).toEqual(ids(1, 300));
    const held = batches
      .flatMap((one) => one.entries as { sourceLogId: number; counts: unknown }[])
      .filter((entry) => entry.counts !== null);
    expect(held.map((entry) => entry.sourceLogId)).toEqual([150]);
  });

  test('shows what the last sync did in the head line: its counts and its two instants, each to the millisecond as every line of the form has them', async () => {
    const shadow = await shadowOf();
    const synced = await syncInto(
      shadow,
      directoryOf(
        [personLine(personId)],
        [deviceLine(deviceIdOf(1), personId), deviceLine(deviceIdOf(2), personId)],
        '2026-11-30T11:30:00.412Z',
      ),
    );
    expect(synced.code).toBe(0);
    const input = exampleStream();
    const { printed } = await report(shadow, input);
    const [head] = appended(printed, input.length);
    expect(head?.sync).toEqual({
      readAt: '2026-11-30T11:30:00.412Z',
      at: '2026-11-30T12:02:00.000Z',
      created: 1,
      updated: 0,
      unchanged: 2,
      skippedRemoved: 0,
      skippedErased: 0,
      mismatched: 0,
      refused: 0,
      pendingDevices: 0,
    });
    expect(lineOk('s.head', head)).toBe(true);
  });

  test('carries the count of lines the last sync refused in the head line, which still fits its form', async () => {
    const shadow = await shadowOf();
    const synced = await syncInto(
      shadow,
      directoryOf(
        [personLine(personId), personLine(personOf(1), 'Mars/Base')],
        [deviceLine(deviceIdOf(1), personId), deviceLine(deviceIdOf(2), personOf(1))],
      ),
    );
    expect(synced.code).toBe(2);
    const input = exampleStream();
    const { printed } = await report(shadow, input);
    const [head] = appended(printed, input.length);
    expect(head?.sync).toMatchObject({ refused: 2 });
    expect(lineOk('s.head', head)).toBe(true);
  });

  test('prints no coordinate, Wi-Fi name, time of a position or device id in its own lines', async () => {
    const shadow = await shadowOf();
    const input = exampleStream();
    const { printed } = await report(shadow, input);
    const own = JSON.stringify(appended(printed, input.length));
    for (const canary of [
      '47.1234567',
      '2025-03-01T08:15:02',
      '1740816902',
      '08:15',
      device.id,
      personId,
    ]) {
      expect(own).not.toContain(canary);
    }
  });
});
