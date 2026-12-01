import { expect } from 'vitest';
import { receiptFor } from './mirror-checks.ts';
import { bodyOf } from './sign-message.ts';
import { key, type Shadow } from './start-shadow.ts';

/** The answer to a posted wire as the receipt's outcome and code. */
export async function answered(current: Shadow, wire: Parameters<typeof bodyOf>[1]) {
  const answer = (await (await current.post(bodyOf(key, wire))).json()) as {
    outcome: string;
    code: string;
  };
  expect(answer).toEqual(receiptFor(wire, answer.outcome, answer.code));
  return `${answer.outcome} ${answer.code}`;
}

/** Runs purgeRemoved until it says nothing remains; answers how many calls. */
export async function purgeAll(current: Shadow) {
  for (let calls = 1; ; calls += 1) {
    const step = (await current.operator.invoke('tracks.purgeRemoved', {})) as {
      remaining: boolean;
    };
    if (!step.remaining) return calls;
  }
}
