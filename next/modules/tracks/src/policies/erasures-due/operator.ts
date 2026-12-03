import { defineRule } from '@keelwerk/core';
import { erasuresDue } from '../../actions/erasures-due.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, erasuresDue, {
  effect: 'allow',
  principal: 'operator',
});
