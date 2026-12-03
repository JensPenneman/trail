import { defineRule } from '@keelwerk/core';
import { erasureCommand } from '../../actions/erasure-command.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, erasureCommand, {
  effect: 'allow',
  principal: 'operator',
});
