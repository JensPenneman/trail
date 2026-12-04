import { defineRule } from '@keelwerk/core';
import { me } from '../../actions/me.ts';
import { peopleBase } from '../../base.ts';
import { bySession } from '../../lib/by-session.ts';

export const session = defineRule(peopleBase, me, {
  effect: 'allow',
  principal: 'user',
  when: (ctx) => bySession(ctx.principal),
});
