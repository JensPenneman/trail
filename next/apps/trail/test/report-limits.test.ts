import { expect, test } from 'vitest';
import type { Invoke } from '../ops/operator.ts';
import { dayLimit, runReport } from '../ops/run-report.ts';
import { line } from './support/report-kit.ts';

const cell = { n: 0, sha: '' };
/** A shadow that holds nothing: the answers of an empty tenant, in the form of the lines. */
const empty =
  (day: Record<string, unknown> = {}): Invoke =>
  async (action) => {
    const answers: Record<string, unknown> = {
      'tracks.seedStatus': { seeded: false },
      'tracks.mirrorDuties': {
        erasuresWaiting: 0,
        destructionsWaiting: 0,
        rangeDeletionsWaiting: 0,
      },
      'tracks.compareDevices': { devices: [] },
      'tracks.compareDay': {
        state: 'live',
        ahead: false,
        kinds: { positions: cell, visits: cell, trips: cell, events: cell },
        ...day,
      },
    };
    return answers[action];
  };

/** A stream of `days` lines `p.day` between the head and the end that counts them. */
const streamOf = (days: number) => [
  line('p.head'),
  ...Array.from({ length: days }, () =>
    line('p.day', { reasons: ['window'], positionsKept: null }),
  ),
  line('p.end', {
    counts: { device: 0, pending: 0, erasure: 0, day: days, ingest: 0, gap: 0, lost: 0 },
  }),
];

async function run(days: number, invoke: Invoke = empty()) {
  const printed: string[] = [];
  let opened = false;
  async function* lines() {
    for (const one of streamOf(days)) yield JSON.stringify(one);
  }
  const code = await runReport(
    lines(),
    (text) => printed.push(text),
    {},
    {
      now: () => Temporal.Instant.from('2026-12-12T03:00:00.000Z'),
      open: async () => {
        opened = true;
        return { invoke, stop: async () => {} };
      },
    },
  );
  return { code, printed, opened };
}

test('a stream of 50,000 days (the limit) is answered, one more day is refused before the runtime opens and before it is echoed', async () => {
  expect(dayLimit).toBe(50_000);
  const under = await run(50_000);
  expect(under.code).toBe(0);
  expect(under.opened).toBe(true);
  expect(under.printed.filter((text) => text.startsWith('{"line":"s.day"')).length).toBe(50_000);
  const over = await run(50_001);
  expect(over.code).toBe(1);
  expect(over.opened).toBe(false);
  // the head and the days up to the limit were echoed, the day over it was not, then one error
  expect(over.printed.length).toBe(50_002);
  expect(over.printed.at(-1)).toBe(JSON.stringify({ line: 's.error', code: 'too_many_days' }));
});

test('a line of the shadow that is not of the form of its kind is never printed: one s.error, after the echo only', async () => {
  const { code, printed } = await run(2, empty({ state: 'gone' }));
  expect(code).toBe(1);
  expect(printed.length).toBe(5);
  expect(printed.at(-1)).toBe(JSON.stringify({ line: 's.error', code: 'answer_form' }));
});
