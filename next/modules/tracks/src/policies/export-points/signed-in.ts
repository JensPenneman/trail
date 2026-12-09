import { defineRule } from '@keelwerk/core';
import { exportPoints } from '../../actions/export-points.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, exportPoints, {
  effect: 'allow',
  principal: 'user',
});
