import { defineRule } from '@keelwerk/core';
import { presetDelivered } from '../../actions/preset-delivered.ts';
import { devicesBase } from '../../base.ts';

export const system = defineRule(devicesBase, presetDelivered, {
  effect: 'allow',
  principal: 'system',
});
