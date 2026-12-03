import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { config } from './config.ts';
import { deviceRemoval } from './entities/device-removal.ts';
import { erasureRequest } from './entities/erasure-request.ts';
import { logEntry } from './entities/log-entry.ts';
import { mirrorDelivery } from './entities/mirror-delivery.ts';
import { rangeDeletion } from './entities/range-deletion.ts';
import { reject } from './entities/reject.ts';
import { seedImport } from './entities/seed-import.ts';
import { seedState } from './entities/seed-state.ts';
import { syncState } from './entities/sync-state.ts';
import { trackHour } from './entities/track-hour.ts';

const tracksBaseDef = defineModuleBase({
  id: 'tracks',
  version: '0.1.0',
  requires: [people, devices],
  config,
  entities: {
    deviceRemoval,
    erasureRequest,
    logEntry,
    mirrorDelivery,
    rangeDeletion,
    reject,
    seedImport,
    seedState,
    syncState,
    trackHour,
  },
});

export interface TracksBase extends ModuleBaseType<typeof tracksBaseDef> {}
export const tracksBase: TracksBase = tracksBaseDef;
