import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { config } from './config.ts';
import { mirrorDelivery } from './entities/mirror-delivery.ts';
import { seedState } from './entities/seed-state.ts';

const tracksBaseDef = defineModuleBase({
  id: 'tracks',
  version: '0.1.0',
  requires: [people],
  config,
  entities: { mirrorDelivery, seedState },
});

export interface TracksBase extends ModuleBaseType<typeof tracksBaseDef> {}
export const tracksBase: TracksBase = tracksBaseDef;
