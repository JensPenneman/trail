import type { Clock } from '@keelwerk/core';

const budgetMs = 3 * 60 * 1000;

/** What a pass runs on: the clock a duty's time is read on, and the signal that ends the pass between two calls. */
export interface Run {
  readonly clock: Clock;
  readonly signal: AbortSignal;
}

/** The time check of one duty: true once the pass is aborted or the duty has spent its three minutes. */
export function budgetOf(run: Run): () => boolean {
  const started = run.clock.now().epochMilliseconds;
  return () => run.signal.aborted || run.clock.now().epochMilliseconds - started >= budgetMs;
}

/**
 * Calls `step` with `first`, then with what `next` makes of each answer, until `next` has none
 * (answers true), or the duty makes no progress (the next input is the one just sent) or is over
 * (answers false). A call that fails throws; the caller ends the duty there.
 */
export async function follow<Input, Answer>(
  first: Input,
  step: (input: Input) => Promise<Answer>,
  next: (answer: Answer, input: Input) => Input | undefined,
  over: () => boolean,
): Promise<boolean> {
  for (let input: Input | undefined = first; input !== undefined; ) {
    if (over()) return false;
    const following = next(await step(input), input);
    if (JSON.stringify(following) === JSON.stringify(input)) return false;
    input = following;
  }
  return true;
}
