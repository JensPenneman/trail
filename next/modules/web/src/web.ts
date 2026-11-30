import { contracts, defineTransportModule } from '@keelwerk/core';
import { mirrorRoute } from './executors/mirror-route.ts';

/**
 * Trail's own transport: the routes that are not the framework's API. In the first stage only the
 * receiving end of production's mirror, `/_mirror/v1`. It holds no key and writes nothing: the
 * action it invokes checks and decides.
 */
export const web = defineTransportModule({
  id: 'web',
  requires: [contracts.httpHost],
  transport: {
    name: 'web',
    capabilities: { streaming: [], batching: false, binary: false },
    static: {},
    check: () => [],
    artifacts: () => [],
    mount: (ctx) => {
      ctx.host.route(
        { app: ctx.app, transport: 'web', prefix: '/_mirror/v1' },
        mirrorRoute(ctx.invoker, ctx.log),
      );
      return Promise.resolve({ close: () => Promise.resolve() });
    },
  },
});
