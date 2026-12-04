import { defineRule } from '@keelwerk/core';
import { importMapTiles } from '../../actions/import-map-tiles.ts';
import { processingBase } from '../../base.ts';

export const operator = defineRule(processingBase, importMapTiles, {
  effect: 'allow',
  principal: 'operator',
});
