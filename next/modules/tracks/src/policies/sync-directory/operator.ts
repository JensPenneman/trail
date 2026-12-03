import { defineRule } from '@keelwerk/core';
import { syncDirectory } from '../../actions/sync-directory.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, syncDirectory, {
  effect: 'allow',
  principal: 'operator',
});
