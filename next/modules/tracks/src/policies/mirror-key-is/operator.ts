import { defineRule } from '@keelwerk/core';
import { mirrorKeyIs } from '../../actions/mirror-key-is.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, mirrorKeyIs, {
  effect: 'allow',
  principal: 'operator',
});
