import { defineRule } from '@keelwerk/core';
import { recordImport } from '../../actions/record-import.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, recordImport, {
  effect: 'allow',
  principal: 'operator',
});
