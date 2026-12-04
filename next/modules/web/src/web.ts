import { contracts, defineTransportModule } from '@keelwerk/core';
import { mountWeb } from './executors/mount-web.ts';
import type { Variables } from './read-settings.ts';

/**
 * Trail's own transport: every HTTP path of the dashboard's API under `/api` (the request chain,
 * the error body, health and configuration) and the receiving end of production's mirror,
 * `/_mirror/v1`. The settings come from the environment `variables` (names as production Trail's
 * configuration has them); `perMinute` is the budget of one client address, 600 unless a test
 * lowers it.
 */
export const createWeb = (variables: Variables, perMinute = 600) =>
  defineTransportModule({
    id: 'web',
    requires: [contracts.httpHost],
    transport: {
      name: 'web',
      capabilities: { streaming: [], batching: false, binary: false },
      static: {},
      check: () => [],
      artifacts: () => [],
      mount: (ctx) => mountWeb(ctx, variables, perMinute),
    },
  });
