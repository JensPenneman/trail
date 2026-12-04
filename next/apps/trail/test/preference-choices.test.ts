import { heatMeasures } from '@trail/contracts/heatmap';
import { mapStyles, pathColours } from '@trail/contracts/preferences';
import { processingLevels } from '@trail/contracts/transport';
import { preferenceChoices } from '@trail-next/module-people/preference-choices';
import { expect, test } from 'vitest';

test("the choices of the preferences are the dashboard contract's, in its order", () => {
  expect(preferenceChoices).toEqual({
    mapStyle: mapStyles,
    level: processingLevels,
    heat: heatMeasures,
    color: pathColours,
  });
});
