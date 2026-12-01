import { defineRule } from '@keelwerk/core';
import { importLogEntries } from '../../actions/import-log-entries.ts';
import { tracksBase } from '../../base.ts';

export const operator = defineRule(tracksBase, importLogEntries, {
  effect: 'allow',
  principal: 'operator',
});
