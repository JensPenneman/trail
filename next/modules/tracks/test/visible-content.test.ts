import { describe, expect, test } from 'vitest';
import type { HourContent } from '../src/lib/hour-content.ts';
import { passedContent } from '../src/lib/passed-content.ts';
import { visibleContent } from '../src/lib/visible-content.ts';

const at = (time: string) => `2026-11-30T${time}.000Z`;
const content = (mark: number): HourContent => ({
  mark,
  positions: [{ recordedAt: at('10:05:00') }, { recordedAt: at('10:30:00') }],
  visits: [{ recordedAt: at('10:10:00'), arrivedAt: at('09:50:00') }],
  trips: [{ startedAt: at('10:20:00'), endedAt: at('11:20:00') }],
  events: [{ recordedAt: at('10:15:00'), action: 'did_enter_background' }],
});
const deletion = (n: number, from = '10:00:00', to = '10:30:00') => ({
  n,
  rangeFrom: at(from),
  rangeTo: at(to),
});

describe('visibleContent', () => {
  test('hides the four kinds by their key times in [from, to), keeps a record at `to`, and answers the content itself when nothing is hidden', () => {
    const hidden = visibleContent(content(0), [deletion(1)]);
    expect(hidden).toEqual({
      mark: 0,
      positions: [{ recordedAt: at('10:30:00') }],
      visits: [],
      trips: [],
      events: [],
    });
    const same = content(0);
    expect(visibleContent(same, [deletion(1, '11:00:00', '12:00:00')])).toBe(same);
    expect(visibleContent(same, [])).toBe(same);
  });

  test('hides a record only for a deletion recorded after the row was last written: a deletion at or below the mark does not', () => {
    expect(visibleContent(content(1), [deletion(1)]).positions).toHaveLength(2);
    expect(visibleContent(content(1), [deletion(2)]).positions).toHaveLength(1);
    expect(
      visibleContent(content(0), [
        deletion(1, '10:00:00', '10:06:00'),
        deletion(2, '10:29:00', '10:31:00'),
      ]).positions,
    ).toEqual([]);
  });
});

describe('passedContent', () => {
  test('raises the mark to `through`, never lowers it, and keeps a deletion above `through` pending over the row', () => {
    expect(passedContent(content(0), [deletion(1)], 1)?.mark).toBe(1);
    expect(passedContent(content(3), [deletion(4)], 2)?.mark).toBe(3);
    const pendingAbove = passedContent(
      content(0),
      [deletion(1, '10:00:00', '10:06:00'), deletion(5, '10:29:00', '10:31:00')],
      1,
    );
    // The deletion above `through` was applied to the records too (they are gone), but only `through` is marked.
    expect(pendingAbove?.positions).toEqual([]);
    expect(pendingAbove?.mark).toBe(1);
    expect(visibleContent(pendingAbove as HourContent, [deletion(5)]).positions).toEqual([]);
    expect(
      visibleContent(
        { ...(pendingAbove as HourContent), positions: [{ recordedAt: at('10:30:30') }] },
        [deletion(5, '10:29:00', '10:31:00')],
      ).positions,
    ).toEqual([]);
  });

  test('answers null when no record is hidden, so the row is not written', () => {
    expect(passedContent(content(0), [deletion(1, '11:00:00', '12:00:00')], 1)).toBeNull();
    expect(passedContent(content(1), [deletion(1)], 1)).toBeNull();
  });
});
