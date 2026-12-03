import { digestOf } from '@trail-next/module-tracks/digest-of';
import { expect, test } from 'vitest';
import { compareDay, seedHours } from './support/compare-kit.ts';
import { observeLoads } from './support/observe-loads.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

test('a day of 86,400 positions in 24 hour rows is one call that loads the hour rows once, and no page or cut leaves a position out', async () => {
  const shadow = await started();
  const hours = Object.fromEntries(
    Array.from({ length: 24 }, (_, hour) => {
      const name = `2026-11-30T${String(hour).padStart(2, '0')}`;
      // Records of the three members every position has: the size of the day is the point.
      const positions = Array.from({ length: 3600 }, (__, second) => ({
        recordedAt: `${name}:${String(Math.floor(second / 60)).padStart(2, '0')}:${String(second % 60).padStart(2, '0')}.000Z`,
        lat: 10.5,
        lon: 20.25,
      }));
      return [name, { positions }];
    }),
  );
  await seedHours(shadow, { 1: hours });
  const seen = observeLoads(shadow.runtime.adapter);
  const answer = await compareDay(shadow, 1, '2026-11-30');
  expect(seen.filter((entity) => entity === 'tracks.trackHour')).toHaveLength(1);
  expect(answer.kinds.positions).toEqual(
    digestOf(
      'positions',
      Object.values(hours).flatMap(({ positions }) => positions),
    ),
  );
  expect(answer.kinds.positions?.n).toBe(86_400);
});
