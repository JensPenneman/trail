import { defineRule } from '@keelwerk/core';
import { deviceOfToken } from '../../actions/device-of-token.ts';
import { devicesBase } from '../../base.ts';

export const open = defineRule(devicesBase, deviceOfToken, { effect: 'allow', public: true });
