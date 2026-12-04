import { defineRule } from '@keelwerk/core';
import { requeueAll } from '../../actions/requeue-all.ts';
import { processingBase } from '../../base.ts';

export const operator = defineRule(processingBase, requeueAll, {
  effect: 'allow',
  principal: 'operator',
});
