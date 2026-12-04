import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { dayMark } from './entities/day-mark.ts';
import { dayStat } from './entities/day-stat.ts';
import { logEntry } from './entities/log-entry.ts';
import { reject } from './entities/reject.ts';
import { seedImport } from './entities/seed-import.ts';
import { trackHour } from './entities/track-hour.ts';

const tracksBaseDef = defineModuleBase({
  id: 'tracks',
  version: '0.1.0',
  requires: [people, devices],
  entities: { dayMark, dayStat, logEntry, reject, seedImport, trackHour },
});

export interface TracksBase extends ModuleBaseType<typeof tracksBaseDef> {}
export const tracksBase: TracksBase = tracksBaseDef;
