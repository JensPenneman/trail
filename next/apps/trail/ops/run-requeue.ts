import { setTimeout as sleep } from 'node:timers/promises';
import { codeOf } from './call.ts';
import { type Invoke, openOperator } from './operator.ts';
import { Refusal } from './refusal.ts';
import type { Streams } from './run-setup.ts';

/** The steps, in order: the processed rows of every hour of the history, then the day figures. */
const steps = ['processing.requeueAll', 'tracks.requeueDays'];
/**
 * How long `--wait` pauses between two reads of the queue: a little more than the passes' own
 * interval (3 seconds).
 */
const pauseMs = 5000;
/**
 * How many reads in a row must find the queue empty before `--wait` ends: the chains that fill it
 * are jobs, which a read may see between two of their pages.
 */
const emptyReads = 3;

interface Status {
  readonly dirtyRanges: number;
  readonly staleDevices: number;
  readonly dayMarks: number;
  readonly [count: string]: unknown;
}

/**
 * The requeue (an ops program, which the operator runs after an import or a change to the
 * processing): `[processing.requeueAll] [tracks.requeueDays]` names the steps (both, in that order,
 * when none is named), each called once as the operator; `--wait` then reads the queue (the
 * processing's dirty ranges and the tracks' live day marks) every {@link pauseMs} until both have
 * been empty {@link emptyReads} times in a row and, when processing's step ran, no device with
 * hour rows is left whose last pass is older than the algorithms (`staleDevices`): the queue is
 * empty also before the chains have run or when every one of them was refused, and the program
 * must not end then. The queue is worked by the running app (this program's
 * own process only serves: with the app stopped a wait never ends; Ctrl-C ends it, and what is
 * queued stays queued). Safe to repeat: a day that is queued already is not queued twice, and a
 * run on a history that is processed queues the same work again and changes no row. Prints one
 * line, the steps and the counts of processing's tables, or `{ code }`: never a value.
 */
export async function runRequeue(
  argv: readonly string[],
  { out, err }: Streams,
  deps: {
    env: Readonly<Record<string, string | undefined>>;
    open?: typeof openOperator;
    pause?: (ms: number) => Promise<void>;
  },
): Promise<number> {
  let operator: Awaited<ReturnType<typeof openOperator>> | undefined;
  try {
    const named = argv.filter((word) => !word.startsWith('--'));
    const flags = argv.filter((word) => word.startsWith('--'));
    if (named.some((step) => !steps.includes(step)) || flags.some((flag) => flag !== '--wait')) {
      throw new Refusal('unknown_argument');
    }
    operator = await (deps.open ?? openOperator)(deps.env, 'requeue');
    const invoke: Invoke = operator.invoke;
    const run = steps.filter((step) => named.length === 0 || named.includes(step));
    for (const step of run) await invoke(step, {});
    const status = async () => {
      const ranges = (await invoke('processing.status', {})) as {
        dirtyRanges: number;
        staleDevices: number;
      };
      const { dayMarks } = (await invoke('tracks.seedStatus', {})) as { dayMarks: number };
      return { ...ranges, dayMarks } as Status;
    };
    // processing's step is done when no device with hours is left whose last pass is older than
    // the algorithms: an empty queue alone is also what a queue looks like before its chains ran
    const passes = run.includes('processing.requeueAll');
    const idle = (read: Status) =>
      read.dirtyRanges === 0 && read.dayMarks === 0 && (!passes || read.staleDevices === 0);
    let now = await status();
    if (flags.includes('--wait')) {
      for (let empty = idle(now) ? 1 : 0; empty < emptyReads; ) {
        await (deps.pause ?? sleep)(pauseMs);
        now = await status();
        empty = idle(now) ? empty + 1 : 0;
      }
    }
    out(JSON.stringify({ requeued: run, ...now }));
    return 0;
  } catch (error) {
    err(
      JSON.stringify({ code: error instanceof Refusal ? error.code : (codeOf(error) ?? 'failed') }),
    );
    return 1;
  } finally {
    await operator?.stop();
  }
}
