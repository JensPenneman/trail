import type { Draft, EffectDraft } from '@keelwerk/core';

/** What deciding one change comes to: its outcome for the receipt, and what the unit writes. */
export interface Decided {
  readonly outcome: 'applied' | 'deferred' | 'refused';
  readonly code: string;
  readonly answerSha256: string;
  readonly events: readonly Draft[];
  readonly effects: readonly EffectDraft[];
}
