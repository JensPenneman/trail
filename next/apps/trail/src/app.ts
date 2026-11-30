import { type AppType, defineApp } from '@keelwerk/core';
import { modules } from './modules.ts';

const trailDef = defineApp({ id: 'trail', modules });

export interface Trail extends AppType<typeof trailDef> {}
export const trail: Trail = trailDef;
