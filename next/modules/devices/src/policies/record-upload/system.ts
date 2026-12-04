import { defineRule } from '@keelwerk/core';
import { recordUpload } from '../../actions/record-upload.ts';
import { devicesBase } from '../../base.ts';

export const system = defineRule(devicesBase, recordUpload, {
  effect: 'allow',
  principal: 'system',
});
