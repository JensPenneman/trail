import { defineRule } from '@keelwerk/core';
import { deleteRange } from '../../actions/delete-range.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, deleteRange, { effect: 'allow', principal: 'user' });
