import { defineRule } from '@keelwerk/core';
import { mirrorDuties } from '../../actions/mirror-duties.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, mirrorDuties, {
  effect: 'allow',
  principal: 'operator',
});
