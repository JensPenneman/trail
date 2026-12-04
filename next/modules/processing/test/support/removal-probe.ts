import {
  defineApp,
  defineCommand,
  defineModule,
  defineModuleBase,
  defineRule,
  field,
  invoke,
  shape,
  system,
} from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { processing } from '../../src/module.generated.ts';

const probeBase = defineModuleBase({
  id: 'removalprobe',
  version: '0.0.0',
  requires: [processing, devices],
});

/** Asks for the removal of the processed rows of a device, as the reaction to a deleted device does. */
const remove = defineCommand(probeBase, {
  input: shape({ deviceId: field.ref(devices, 'device') }),
  execution: 'sync',
  principal: 'operator',
  decide: (input) => ({
    events: [],
    effects: [
      invoke(
        'processing.removeDeviceRows',
        { deviceId: input.deviceId },
        { as: system('device deleted'), prefer: 'async' },
      ),
    ],
  }),
});

const probe = defineModule(probeBase, {
  actions: { remove },
  policies: {
    remove: { operator: defineRule(probeBase, remove, { effect: 'allow', principal: 'operator' }) },
  },
});

export const withRemoval = defineApp({
  id: 'removal',
  modules: [processing, auth, people, devices, tracks, probe] as const,
});
