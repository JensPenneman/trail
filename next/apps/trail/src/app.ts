import { type AppType, defineApp } from '@keelwerk/core';
import { modules } from './modules.ts';

const trailDef = defineApp({
  id: 'trail',
  modules,
  policies: {
    add: [
      {
        // The mirror's action is open to anyone, so only the module's own route may carry it: a call over
        // the general endpoints (invoke, batch, live) is refused before it runs and leaves no receipt.
        id: 'trail.mirrorApplyGeneralEndpoints',
        module: 'app',
        effect: 'deny',
        subject: { transports: ['http'] },
        actions: ['tracks.mirrorApply'],
        reason: 'The mirror message is taken in by its own route only.',
      },
    ],
  },
});

export interface Trail extends AppType<typeof trailDef> {}
export const trail: Trail = trailDef;
