import { deviceModeResponseSchema } from '@trail/contracts/transport';
import { describe, expect, test } from 'vitest';
import { useDeployed } from './support/start-deployed.ts';
import {
  adaId as ada,
  adasPhone,
  bobsPhone,
  stayWalk,
  stayWalkStay,
  transportWorld,
} from './support/transport-kit.ts';

const started = useDeployed();
const toggle = (changes: object = {}) => ({
  deviceId: adasPhone,
  kind: 'toggle',
  fromAt: '2026-12-01T00:55:00.000Z',
  toAt: null,
  mode: 'bus',
  source: 'ui',
  createdAt: '2026-12-01T00:55:00.000Z',
  revokedAt: null,
  ...changes,
});
const modeAt = (at: string) => `/api/v1/devices/${at}/mode`;

describe('GET /api/v1/devices/{id}/mode', () => {
  test('tells what the device is doing now while its last segment is recent, and nothing once it is not', async () => {
    const s = await started();
    s.time.at = Temporal.Instant.from('2026-12-01T01:35:00Z');
    const world = await transportWorld(s);
    await world.feed(ada, adasPhone, stayWalkStay);
    await world.drain();
    const last = String((await world.segments()).at(-1)?.id);
    const now = await world.get(modeAt(adasPhone));
    expect(now.status).toBe(200);
    expect(deviceModeResponseSchema.parse(JSON.parse(now.text))).toEqual({
      mode: {
        override: null,
        current: {
          mode: 'stationary',
          setByUser: false,
          since: '2026-12-01T01:00:10.000Z',
          segmentId: last,
        },
      },
    });
    // The walk before it, once it is the latest: not the case here; a later time leaves nothing recent.
    s.time.at = Temporal.Instant.from('2026-12-01T02:35:00Z');
    expect(JSON.parse((await world.get(modeAt(adasPhone))).text)).toEqual({
      mode: { override: null, current: null },
    });
  });

  test('shows the mode of a walk the owner set, and an open quick toggle he brought in, until a stay ends it', async () => {
    const s = await started();
    s.time.at = Temporal.Instant.from('2026-12-01T01:03:00Z');
    const world = await transportWorld(s);
    await world.feed(ada, adasPhone, stayWalk);
    await world.drain();
    const walk = String((await world.segments()).at(-1)?.id);
    expect(JSON.parse((await world.get(modeAt(adasPhone))).text).mode.current).toMatchObject({
      mode: 'walking',
      setByUser: false,
      segmentId: walk,
    });
    await s.operator('processing.importModeOverrides', {
      personId: ada,
      rows: JSON.stringify([toggle()]),
    });
    const answer = deviceModeResponseSchema.parse(
      JSON.parse((await world.get(modeAt(adasPhone))).text),
    );
    expect(answer.mode.override).toMatchObject({
      deviceId: adasPhone,
      kind: 'toggle',
      mode: 'bus',
      from: '2026-12-01T00:55:00.000Z',
      until: null,
      source: 'ui',
    });
    expect(answer.mode.current).toMatchObject({ mode: 'bus', setByUser: true, segmentId: walk });
    // A revoked toggle shows nothing.
    const other = await started();
    other.time.at = Temporal.Instant.from('2026-12-01T01:03:00Z');
    const second = await transportWorld(other);
    await second.feed(ada, adasPhone, stayWalk);
    await other.operator('processing.importModeOverrides', {
      personId: ada,
      rows: JSON.stringify([toggle({ revokedAt: '2026-12-01T01:00:00.000Z' })]),
    });
    expect(JSON.parse((await second.get(modeAt(adasPhone))).text).mode.override).toBeNull();
  });

  test('a toggle ends at the first stay of ten minutes or more after it began', async () => {
    const s = await started();
    s.time.at = Temporal.Instant.from('2026-12-01T01:35:00Z');
    const world = await transportWorld(s);
    await world.feed(ada, adasPhone, stayWalkStay);
    await world.drain();
    await s.operator('processing.importModeOverrides', {
      personId: ada,
      rows: JSON.stringify([toggle()]),
    });
    expect(JSON.parse((await world.get(modeAt(adasPhone))).text).mode.override).toBeNull();
  });

  test("answers an unknown device, another person's device and an id that is none alike", async () => {
    const s = await started();
    const world = await transportWorld(s);
    const answers = await Promise.all(
      [bobsPhone, '01900000-0000-7000-8000-0000000000ff', 'nope'].map((id) =>
        world.get(modeAt(id)),
      ),
    );
    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404]);
    expect(new Set(answers.map((answer) => answer.text)).size).toBe(1);
  });
});
