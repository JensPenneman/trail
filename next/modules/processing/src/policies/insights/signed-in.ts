import { defineRule } from '@keelwerk/core';
import { insights } from '../../actions/insights.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, insights, {
  effect: 'allow',
  principal: 'user',
});
