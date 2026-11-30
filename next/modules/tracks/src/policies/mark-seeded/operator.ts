import { defineRule } from '@keelwerk/core';
import { markSeeded } from '../../actions/mark-seeded.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, markSeeded, {
  effect: 'allow',
  principal: 'operator',
});
