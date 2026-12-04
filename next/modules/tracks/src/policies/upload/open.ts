import { defineRule } from '@keelwerk/core';
import { upload } from '../../actions/upload.ts';
import { tracksBase } from '../../base.ts';

export const open = defineRule(tracksBase, upload, { effect: 'allow', public: true });
