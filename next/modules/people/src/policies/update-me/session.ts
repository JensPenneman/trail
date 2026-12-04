import { defineRule } from '@keelwerk/core';
import { updateMe } from '../../actions/update-me.ts';
import { peopleBase } from '../../base.ts';
import { bySession } from '../../lib/by-session.ts';

export const session = defineRule(peopleBase, updateMe, {
  effect: 'allow',
  principal: 'user',
  when: (ctx) => bySession(ctx.principal),
});
