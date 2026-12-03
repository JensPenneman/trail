import { defineRule } from '@keelwerk/core';
import { knownIds } from '../../actions/known-ids.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, knownIds, {
  effect: 'allow',
  principal: 'operator',
});
