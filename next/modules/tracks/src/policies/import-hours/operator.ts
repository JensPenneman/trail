import { defineRule } from '@keelwerk/core';
import { importHours } from '../../actions/import-hours.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, importHours, {
  effect: 'allow',
  principal: 'operator',
});
