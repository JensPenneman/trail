import { defineRule } from '@keelwerk/core';
import { bySession } from '@trail-next/module-people/by-session';
import { clearSegmentMode } from '../../actions/clear-segment-mode.ts';
import { processingBase } from '../../base.ts';

export const sessionOnly = defineRule(processingBase, clearSegmentMode, {
  effect: 'deny',
  principal: 'user',
  when: (ctx) => !bySession(ctx.principal),
  reason: 'Only a person signed in with a session sets or resets the mode of a move.',
});
