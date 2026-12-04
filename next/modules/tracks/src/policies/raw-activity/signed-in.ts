import { defineRule } from '@keelwerk/core';
import { rawActivity } from '../../actions/raw-activity.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, rawActivity, { effect: 'allow', principal: 'user' });
