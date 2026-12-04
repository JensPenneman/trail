import { defineRule } from '@keelwerk/core';
import { requeueDays } from '../../actions/requeue-days.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, requeueDays, {
  effect: 'allow',
  principal: 'operator',
});
