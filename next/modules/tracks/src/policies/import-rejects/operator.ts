import { defineRule } from '@keelwerk/core';
import { importRejects } from '../../actions/import-rejects.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, importRejects, {
  effect: 'allow',
  principal: 'operator',
});
