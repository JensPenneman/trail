import { describe, expect, test } from 'vitest';
import { runReport } from '../ops/run-report.ts';
import { seedHours } from './support/compare-kit.ts';
import { exampleStream, line, report, textOf } from './support/report-kit.ts';
import { useShadow } from './support/use-shadow.ts';

const stream = exampleStream();
const head = stream[0] ?? {};
const end = stream.at(-1) ?? {};
const noCounts = { device: 0, pending: 0, erasure: 0, day: 0, ingest: 0, gap: 0, lost: 0 };
const refusal = (code: string) => ({ line: 's.error', code });

describe('mode report refuses a stream, echoing the lines it accepted (not the one it refused), then one s.error and exit 1, and opens no runtime', () => {
  test.each([
    ['no p.end', stream.slice(0, -1), 'no_end', stream.length - 1],
    ['no line at all', [], 'no_end', 0],
    ["a kind of the closed list but not production's", [head, line('s.end')], 'line_unknown', 1],
    ['a kind of the export', [head, { line: 'device' }], 'line_unknown', 1],
    ['an unknown kind', [head, { line: 'p.nonsense' }], 'line_unknown', 1],
    ['a line that names no kind', [head, {}], 'line_unknown', 1],
    ['null', [head, 'null'], 'line_unknown', 1],
    ['a line that is not JSON', [head, 'not json'], 'line_json', 1],
    ['a member missing', [head, { ...line('p.lost'), counts: undefined }], 'line_form', 1],
    ['an extra member', [head, { ...line('p.gap'), extra: 1 }], 'line_form', 1],
    ['a member of the wrong type', [head, line('p.gap', { from: '1' })], 'line_form', 1],
    ['no p.head first', [line('p.gap'), head], 'line_order', 0],
    ['a second p.head', [head, head], 'line_order', 1],
    ['a line after p.end', [...stream, line('p.gap')], 'after_end', stream.length],
    ['counts at p.end that are not the lines met', [head, line('p.gap'), end], 'end_counts', 2],
    [
      'an erasure that p.end does not count',
      [head, line('p.erasure'), line('p.end', { counts: noCounts })],
      'end_counts',
      2,
    ],
  ] as const)('%s', async (_name, input, code, echoed) => {
    const { code: exit, printed, opened } = await report(undefined, input);
    expect(exit).toBe(1);
    expect(opened).toBe(false);
    const given = input.map(textOf);
    expect(printed).toEqual([...given.slice(0, echoed), JSON.stringify(refusal(code))]);
  });
});

describe('mode report when the shadow refuses or cannot be reached', () => {
  const started = useShadow();

  test('prints the code of the refusal and nothing else of its own, exit 1', async () => {
    const printed: string[] = [];
    async function* lines() {
      yield* stream.map((one) => JSON.stringify(one));
    }
    const exit = await runReport(
      lines(),
      (text) => printed.push(text),
      {},
      {
        open: async () => {
          throw Object.assign(new Error('not for printing'), { code: 'core.unavailable' });
        },
      },
    );
    expect(exit).toBe(1);
    expect(printed.slice(stream.length)).toEqual([JSON.stringify(refusal('core.unavailable'))]);
  });

  test('prints no shadow line at all when one answer fails: a day that is no day gives one s.error', async () => {
    const shadow = await started();
    await seedHours(shadow, { 1: {} });
    const input = [
      head,
      line('p.day', { day: '2025-13-45' }),
      line('p.end', {
        counts: { device: 0, pending: 0, erasure: 0, day: 1, ingest: 0, gap: 0, lost: 0 },
      }),
    ];
    const { code, printed } = await report(shadow, input);
    expect(code).toBe(1);
    expect(printed.slice(input.length)).toEqual([JSON.stringify(refusal('failed'))]);
  });
});
