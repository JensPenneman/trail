import type { Decided } from './decided.ts';

/** An outcome that writes nothing. */
export const nothing = (outcome: 'deferred' | 'refused', code: string): Decided => ({
  outcome,
  code,
  answerSha256: '',
  events: [],
  effects: [],
});
