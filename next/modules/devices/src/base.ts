import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { device } from './entities/device.ts';

const devicesBaseDef = defineModuleBase({
  id: 'devices',
  version: '0.1.0',
  requires: [people],
  entities: { device },
});

export interface DevicesBase extends ModuleBaseType<typeof devicesBaseDef> {}
export const devicesBase: DevicesBase = devicesBaseDef;
