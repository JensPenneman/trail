import { defineApp } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { createWeb } from '@trail-next/module-web';

/**
 * The app, the web module reading its settings from `variables`. The one rule over the general
 * endpoints: no action of any module, the framework's own included, is called there by an
 * anonymous or a signed-in caller (that closes module-auth's public sign-up, login and password
 * reset, and the mirror's action). Trail's own routes (transport `web`) and the operator are the
 * only ways in; every check lives in the action a route calls. `perMinute` is the budget of a client
 * address for the API (600 unless a test lowers it).
 */
export const trailOf = (
  variables: Readonly<Record<string, string | undefined>>,
  perMinute?: number,
) =>
  defineApp({
    id: 'trail',
    modules: [people, devices, tracks, createWeb(variables, perMinute)] as const,
    policies: {
      add: [
        {
          id: 'trail.noActionsOverGeneralEndpoints',
          module: 'app',
          effect: 'deny',
          principal: ['anonymous', 'user'],
          subject: { transports: ['http'] },
          actions: ['*'],
          reason:
            "Actions are called through Trail's own routes, never over the general endpoints.",
        },
      ],
    },
  });
