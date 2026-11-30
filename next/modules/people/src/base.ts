import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { person } from './entities/person.ts';

const peopleBaseDef = defineModuleBase({
  id: 'people',
  version: '0.1.0',
  entities: { person },
});

export interface PeopleBase extends ModuleBaseType<typeof peopleBaseDef> {}
export const peopleBase: PeopleBase = peopleBaseDef;
