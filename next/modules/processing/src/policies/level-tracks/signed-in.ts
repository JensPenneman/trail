import { defineRule } from '@keelwerk/core';
import { levelTracks } from '../../actions/level-tracks.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, levelTracks, {
  effect: 'allow',
  principal: 'user',
});
