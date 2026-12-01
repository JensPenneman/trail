import { defineRule } from '@keelwerk/core';
import { purgeRemoved } from '../../actions/purge-removed.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, purgeRemoved, {
  effect: 'allow',
  principal: 'operator',
});
