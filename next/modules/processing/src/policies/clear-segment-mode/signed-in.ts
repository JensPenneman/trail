import { defineRule } from '@keelwerk/core';
import { clearSegmentMode } from '../../actions/clear-segment-mode.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, clearSegmentMode, {
  effect: 'allow',
  principal: 'user',
});
