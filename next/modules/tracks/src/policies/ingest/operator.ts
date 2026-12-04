import { defineRule } from '@keelwerk/core';
import { ingest } from '../../actions/ingest.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, ingest, {
  effect: 'allow',
  principal: 'operator',
});
