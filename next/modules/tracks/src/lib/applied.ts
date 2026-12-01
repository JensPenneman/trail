import type { DecideContext, Draft, EffectDraft, Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import type { Decided } from './decided.ts';
import type { MirrorKind } from './mirror-kinds.ts';

/** An applied change: what it writes, then its delivery row (production's outbox id), in the one unit. */
export function applied(
  ctx: DecideContext<TracksBase>,
  message: { readonly outboxId: Id<'tracks.mirrorDelivery'>; readonly kind: MirrorKind },
  code: string,
  writes: {
    readonly events?: readonly Draft[];
    readonly effects?: readonly EffectDraft[];
    readonly answerSha256?: string;
  } = {},
): Decided {
  const answerSha256 = writes.answerSha256 ?? '';
  return {
    outcome: 'applied',
    code,
    answerSha256,
    events: [
      ...(writes.events ?? []),
      ctx.write.tracks.mirrorDelivery.create({
        id: message.outboxId,
        kind: message.kind,
        outcome: 'applied',
        code,
        answerSha256,
      }),
    ],
    effects: writes.effects ?? [],
  };
}
