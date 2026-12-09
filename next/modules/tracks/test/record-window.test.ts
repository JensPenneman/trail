import { expect, test } from 'vitest';
import { recordWindow } from '../src/lib/overland/record-window.ts';

const day = 86_400_000;
const receivedAt = Date.UTC(2026, 11, 9, 12);

test('a range is clamped to the instants a record can carry: from 1990 on, up to a day past the receipt', () => {
  expect(recordWindow(Date.UTC(1800, 0, 1), Date.UTC(2900, 0, 1), receivedAt)).toEqual({
    fromMs: Date.UTC(1990, 0, 1),
    toMs: receivedAt + day,
  });
});

test('a range inside the window is left as it is', () => {
  const from = Date.UTC(2026, 10, 1);
  const to = Date.UTC(2026, 10, 2);
  expect(recordWindow(from, to, receivedAt)).toEqual({ fromMs: from, toMs: to });
});

test('a range entirely after the window comes back empty', () => {
  const window = recordWindow(receivedAt + 2 * day, receivedAt + 3 * day, receivedAt);
  expect(window.toMs).toBeLessThanOrEqual(window.fromMs);
});
