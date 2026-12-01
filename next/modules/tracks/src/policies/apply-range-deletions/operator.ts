import { defineRule } from '@keelwerk/core';
import { applyRangeDeletions } from '../../actions/apply-range-deletions.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, applyRangeDeletions, {
  effect: 'allow',
  principal: 'operator',
});
