import { defineRule } from '@keelwerk/core';
import { listUsers } from '../../actions/list-users.ts';
import { peopleBase } from '../../base.ts';
import { bySession } from '../../lib/by-session.ts';

export const session = defineRule(peopleBase, listUsers, {
  effect: 'allow',
  principal: 'user',
  when: (ctx) => bySession(ctx.principal),
});
