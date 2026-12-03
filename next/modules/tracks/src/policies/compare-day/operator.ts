import { defineRule } from '@keelwerk/core';
import { compareDay } from '../../actions/compare-day.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, compareDay, {
  effect: 'allow',
  principal: 'operator',
});
