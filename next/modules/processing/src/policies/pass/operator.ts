import { defineRule } from '@keelwerk/core';
import { pass } from '../../actions/pass.ts';
import { processingBase } from '../../base.ts';

export const operator = defineRule(processingBase, pass, {
  effect: 'allow',
  principal: 'operator',
});
