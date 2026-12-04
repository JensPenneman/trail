import { defineRule } from '@keelwerk/core';
import { rawLocations } from '../../actions/raw-locations.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, rawLocations, {
  effect: 'allow',
  principal: 'user',
});
