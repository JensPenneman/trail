import { defineRule } from '@keelwerk/core';
import { recordRangeDelete } from '../../actions/record-range-delete.ts';
import { devicesBase } from '../../base.ts';

export const system = defineRule(devicesBase, recordRangeDelete, {
  effect: 'allow',
  principal: 'system',
});
