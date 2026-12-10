import { defineRule } from '@keelwerk/core';
import { bySession } from '@trail-next/module-people/by-session';
import { deleteRange } from '../../actions/delete-range.ts';
import { tracksBase } from '../../base.ts';

export const sessionOnly = defineRule(tracksBase, deleteRange, {
  effect: 'deny',
  principal: 'user',
  when: (ctx) => !bySession(ctx.principal),
  reason: 'Only a person signed in with a session deletes a range of their records.',
});
