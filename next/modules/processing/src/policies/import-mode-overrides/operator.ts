import { defineRule } from '@keelwerk/core';
import { importModeOverrides } from '../../actions/import-mode-overrides.ts';
import { processingBase } from '../../base.ts';

export const operator = defineRule(processingBase, importModeOverrides, {
  effect: 'allow',
  principal: 'operator',
});
