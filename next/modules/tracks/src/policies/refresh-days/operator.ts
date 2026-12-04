import { defineRule } from '@keelwerk/core';
import { refreshDays } from '../../actions/refresh-days.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, refreshDays, {
  effect: 'allow',
  principal: 'operator',
});
