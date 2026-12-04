import type { AppType } from '@keelwerk/core';
import { trailOf } from './trail-of.ts';

// The app without a settings environment: what `keelwerk generate` and the tests read. The
// deployment builds its own with the process's variables (`.launchway/deployment.ts`).
const trailDef = trailOf({});

export interface Trail extends AppType<typeof trailDef> {}
export const trail: Trail = trailDef;
