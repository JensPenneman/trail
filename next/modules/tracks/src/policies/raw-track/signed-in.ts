import { defineRule } from '@keelwerk/core';
import { rawTrack } from '../../actions/raw-track.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, rawTrack, { effect: 'allow', principal: 'user' });
