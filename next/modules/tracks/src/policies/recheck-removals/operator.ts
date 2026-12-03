import { defineRule } from '@keelwerk/core';
import { recheckRemovals } from '../../actions/recheck-removals.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, recheckRemovals, {
  effect: 'allow',
  principal: 'operator',
});
