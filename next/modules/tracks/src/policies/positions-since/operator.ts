import { defineRule } from '@keelwerk/core';
import { positionsSince } from '../../actions/positions-since.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, positionsSince, {
  effect: 'allow',
  principal: 'operator',
});
