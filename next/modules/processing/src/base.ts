import { defineModuleBase, type ModuleBaseType } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { dirtyRange } from './entities/dirty-range.ts';
import { mapTile } from './entities/map-tile.ts';
import { mapTileData } from './entities/map-tile-data.ts';
import { modeOverride } from './entities/mode-override.ts';
import { processedHour } from './entities/processed-hour.ts';
import { processingState } from './entities/processing-state.ts';
import { segmentDay } from './entities/segment-day.ts';

const processingBaseDef = defineModuleBase({
  id: 'processing',
  version: '0.1.0',
  requires: [people, devices, tracks],
  entities: {
    dirtyRange,
    mapTile,
    mapTileData,
    modeOverride,
    processedHour,
    processingState,
    segmentDay,
  },
});

export interface ProcessingBase extends ModuleBaseType<typeof processingBaseDef> {}
export const processingBase: ProcessingBase = processingBaseDef;
