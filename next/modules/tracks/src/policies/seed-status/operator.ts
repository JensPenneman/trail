import { defineRule } from '@keelwerk/core';
import { seedStatus } from '../../actions/seed-status.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, seedStatus, {
  effect: 'allow',
  principal: 'operator',
});
