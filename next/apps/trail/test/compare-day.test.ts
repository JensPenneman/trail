import { digestOf } from '@trail-next/module-tracks/digest-of';
import { recordText } from '@trail-next/module-tracks/record-text';
import { describe, expect, test } from 'vitest';
import { compareDay, event, position, seedHours, trip, visit } from './support/compare-kit.ts';
import { deleteRangeWire } from './support/deletion-message.ts';
import { bodyOf } from './support/sign-message.ts';
import { key } from './support/start-shadow.ts';
import { sha256Of } from './support/upload-message.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();
const at = (time: string) => `2026-11-30T${time}.000Z`;
const none = { n: 0, sha: '' };

describe('tracks.compareDay', () => {
  test('answers the count and the digest of each kind of the UTC day from the hour rows of that day alone, and {0, ""} for an empty day', async () => {
    const shadow = await started();
    const mine = [position(at('00:00:00')), position(at('23:59:59'), 11.5)];
    await seedHours(shadow, {
      1: {
        '2026-11-29T23': { positions: [position('2026-11-29T23:59:59.000Z')] },
        '2026-11-30T00': { positions: [mine[0] ?? {}] },
        '2026-11-30T23': { positions: [mine[1] ?? {}], events: [event(at('23:30:00'))] },
        '2026-12-01T00': { positions: [position('2026-12-01T00:00:00.000Z')] },
      },
    });
    expect(await compareDay(shadow, 1, '2026-11-30')).toEqual({
      state: 'live',
      ahead: false,
      kinds: {
        positions: digestOf('positions', mine),
        visits: none,
        trips: none,
        events: digestOf('events', [event(at('23:30:00'))]),
      },
    });
    expect((await compareDay(shadow, 1, '2026-11-28')).kinds).toEqual({
      positions: none,
      visits: none,
      trips: none,
      events: none,
    });
  });

  test('shows the records a recorded deletion hides as gone, of all four kinds, and keeps a record at the end of the range', async () => {
    const shadow = await started();
    await seedHours(shadow, {
      1: {
        '2026-11-30T10': {
          positions: [position(at('10:05:00')), position(at('10:30:00'))],
          visits: [visit(at('10:10:00'))],
          trips: [trip(at('10:20:00'))],
          events: [event(at('10:15:00'))],
        },
      },
    });
    const before = await compareDay(shadow, 1, '2026-11-30');
    expect(before.kinds.positions?.n).toBe(2);
    const wire = deleteRangeWire(1, at('10:00:00'), at('10:30:00'));
    expect((await shadow.post(bodyOf(key, wire))).status).toBe(200);
    expect((await compareDay(shadow, 1, '2026-11-30')).kinds).toEqual({
      positions: digestOf('positions', [position(at('10:30:00'))]),
      visits: none,
      trips: none,
      events: none,
    });
  });

  test('puts the events of one time in the order of their actions as UTF-8 bytes, not the stored UTF-16 order', async () => {
    const shadow = await started();
    const [emoji, plain] = [event(at('10:00:00'), '\u{1F600}'), event(at('10:00:00'), '\uE000')];
    await seedHours(shadow, { 1: { '2026-11-30T10': { events: [emoji, plain] } } });
    // UTF-16 puts the emoji (two surrogates) before U+E000, UTF-8 the other way round.
    const texts = [recordText('events', plain), recordText('events', emoji)];
    expect((await compareDay(shadow, 1, '2026-11-30')).kinds.events).toEqual({
      n: 2,
      sha: sha256Of(texts.join('\n')),
    });
  });
});
