import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { person } from './entities/person.ts';

const peopleBaseDef = defineModuleBase({
  id: 'people',
  version: '0.1.0',
  requires: [auth],
  entities: { person },
});

export interface PeopleBase extends ModuleBaseType<typeof peopleBaseDef> {}
export const peopleBase: PeopleBase = peopleBaseDef;
