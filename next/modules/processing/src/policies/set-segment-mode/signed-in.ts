import { defineRule } from '@keelwerk/core';
import { setSegmentMode } from '../../actions/set-segment-mode.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, setSegmentMode, {
  effect: 'allow',
  principal: 'user',
});
