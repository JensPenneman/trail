import { defineRule } from '@keelwerk/core';
import { timeline } from '../../actions/timeline.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, timeline, {
  effect: 'allow',
  principal: 'user',
});
