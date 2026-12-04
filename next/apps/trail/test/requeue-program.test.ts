import { expect, test } from 'vitest';
import { runRequeue } from '../ops/run-requeue.ts';

/** The program with a stand-in operator: the calls it made, in order, and the queue sizes it reads one after the other. */
async function run(
  argv: string[],
  queue: number[],
  failing?: string,
  marks: number[] = [],
  stale: number[] = [],
) {
  const calls: string[] = [];
  const pauses: number[] = [];
  const stops: number[] = [];
  const out: string[] = [];
  const err: string[] = [];
  let reads = 0;
  let markReads = 0;
  const code = await runRequeue(
    argv,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    {
      env: {},
      open: () =>
        Promise.resolve({
          invoke: (action: string) => {
            calls.push(action);
            if (action === failing) return Promise.reject({ code: 'core.not_found' });
            if (action === 'tracks.seedStatus') {
              markReads += 1;
              return Promise.resolve({
                dayMarks: marks[Math.min(markReads, marks.length) - 1] ?? 0,
              });
            }
            if (action !== 'processing.status') return Promise.resolve({});
            reads += 1;
            return Promise.resolve({
              dirtyRanges: queue[Math.min(reads, queue.length) - 1] ?? 0,
              staleDevices: stale[Math.min(reads, stale.length) - 1] ?? 0,
            });
          },
          stop: () => {
            stops.push(1);
            return Promise.resolve();
          },
        }),
      pause: (ms) => {
        pauses.push(ms);
        return Promise.resolve();
      },
    },
  );
  return { code, calls, pauses, stops, out, err };
}

test('calls both steps in order, reads the queue once and stops the operator', async () => {
  const answer = await run([], [7]);
  expect(answer.calls).toEqual([
    'processing.requeueAll',
    'tracks.requeueDays',
    'processing.status',
    'tracks.seedStatus',
  ]);
  expect(answer.out).toEqual([
    '{"requeued":["processing.requeueAll","tracks.requeueDays"],"dirtyRanges":7,"staleDevices":0,"dayMarks":0}',
  ]);
  expect(answer.pauses).toEqual([]);
  expect(answer.stops).toHaveLength(1);
});

test('a step that is named is the only one called; one that is not a step, or a flag that is none, is refused before anything is called', async () => {
  expect((await run(['processing.requeueAll'], [0])).calls).toEqual([
    'processing.requeueAll',
    'processing.status',
    'tracks.seedStatus',
  ]);
  for (const argv of [['processing.requeueDevice'], ['--forever'], ['core.tenant.query']]) {
    const answer = await run(argv, [0]);
    expect(answer).toMatchObject({ code: 1, calls: [], err: ['{"code":"unknown_argument"}'] });
  }
});

test('--wait ends only after the queue was empty three reads in a row: a queue that fills again starts the count anew', async () => {
  // reads: 5 (after the steps), 0, 2, 0, 0, 0 -> empty only from the fourth read on
  const answer = await run(['--wait'], [5, 0, 2, 0, 0, 0]);
  expect(answer.code).toBe(0);
  expect(answer.pauses).toEqual([5000, 5000, 5000, 5000, 5000]);
  expect(answer.out).toEqual([
    '{"requeued":["processing.requeueAll","tracks.requeueDays"],"dirtyRanges":0,"staleDevices":0,"dayMarks":0}',
  ]);
  expect(answer.stops).toHaveLength(1);
});

test('--wait also waits for the live day marks: a queue that is empty while marks are left is not empty', async () => {
  // dirty ranges 0 throughout; marks 4, 0, 0, 1, 0, 0, 0 -> empty only from the fifth read on
  const answer = await run(['--wait'], [0], undefined, [4, 0, 0, 1, 0, 0, 0]);
  expect(answer.code).toBe(0);
  expect(answer.pauses).toHaveLength(6);
  expect(answer.out[0]).toContain('"dayMarks":0');
});

test('--wait is not done while a device with hours was not passed at the current algorithms, though the queue is empty: the chains have not run, or all were refused', async () => {
  // queue and marks empty throughout; stale devices 3, 3, 2, 0, 0, 0 -> empty only from the fourth read on
  const answer = await run(['--wait'], [0], undefined, [], [3, 3, 2, 0, 0, 0]);
  expect(answer.code).toBe(0);
  expect(answer.pauses).toHaveLength(5);
  expect(answer.out[0]).toContain('"staleDevices":0');
  // a step of tracks alone never passes a device: it does not wait for the passes
  const days = await run(['--wait', 'tracks.requeueDays'], [0], undefined, [], [3]);
  expect(days.pauses).toHaveLength(2);
});

test('a refused step prints its code alone, stops the operator and the later steps are not called', async () => {
  const answer = await run([], [0], 'processing.requeueAll');
  expect(answer).toMatchObject({
    code: 1,
    out: [],
    err: ['{"code":"core.not_found"}'],
    calls: ['processing.requeueAll'],
  });
  expect(answer.stops).toHaveLength(1);
});
