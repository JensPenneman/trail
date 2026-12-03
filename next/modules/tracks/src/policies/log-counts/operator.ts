import { defineRule } from '@keelwerk/core';
import { logCounts } from '../../actions/log-counts.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, logCounts, {
  effect: 'allow',
  principal: 'operator',
});
