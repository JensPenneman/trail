import { defineRule } from '@keelwerk/core';
import { compareDevices } from '../../actions/compare-devices.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, compareDevices, {
  effect: 'allow',
  principal: 'operator',
});
