import { defineRule } from '@keelwerk/core';
import { deviceMode } from '../../actions/device-mode.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, deviceMode, {
  effect: 'allow',
  principal: 'user',
});
