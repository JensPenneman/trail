import { defineRule } from '@keelwerk/core';
import { markDirty } from '../../actions/mark-dirty.ts';
import { processingBase } from '../../base.ts';

export const operator = defineRule(processingBase, markDirty, {
  effect: 'allow',
  principal: 'operator',
});
