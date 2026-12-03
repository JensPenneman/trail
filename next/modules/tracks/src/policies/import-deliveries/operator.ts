import { defineRule } from '@keelwerk/core';
import { importDeliveries } from '../../actions/import-deliveries.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, importDeliveries, {
  effect: 'allow',
  principal: 'operator',
});
