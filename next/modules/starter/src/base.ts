import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';

const starterBaseDef = defineModuleBase({
  id: 'starter',
  version: '0.1.0',
});

export interface StarterBase extends ModuleBaseType<typeof starterBaseDef> {}
export const starterBase: StarterBase = starterBaseDef;
