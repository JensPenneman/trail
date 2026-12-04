import { defineRule } from '@keelwerk/core';
import { status } from '../../actions/status.ts';
import { processingBase } from '../../base.ts';

export const operator = defineRule(processingBase, status, {
  effect: 'allow',
  principal: 'operator',
});
