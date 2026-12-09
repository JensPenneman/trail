import { defineApp } from '@keelwerk/core';
import { createWeb } from '@trail-next/module-web';
import { modules } from './modules.ts';

/**
 * The app, the web module reading its settings from `variables`. The one rule over the general
 * endpoints: no action of any module, the framework's own included, is called there by an
 * anonymous or a signed-in caller or by a device token (a service principal) (that closes
 * module-auth's public sign-up, login and password reset). Trail's own routes (transport `web`)
 * and the operator are the only ways in; every check lives in the action a route calls. The
 * service principals of the modules themselves (`core.module`: the timers and reactions) are no
 * caller at an endpoint and the rule leaves them out: a call with no transport counts as one, so
 * no timer would ever run. The line is the principal and not "no transport": a `when` sees the
 * principal, never the transport, and the kernel alone makes a principal of that resolver (a
 * resolver that names it is refused, and a job's stored reference to it is made again by the
 * kernel), so nothing that comes in over an endpoint holds it. `perMinute` is the budget of a client address for the API (600 unless
 * a test lowers it).
 */
export const trailOf = (
  variables: Readonly<Record<string, string | undefined>>,
  perMinute?: number,
) =>
  defineApp({
    id: 'trail',
    modules: [...modules, createWeb(variables, perMinute)] as const,
    policies: {
      add: [
        {
          id: 'trail.noActionsOverGeneralEndpoints',
          module: 'app',
          effect: 'deny',
          principal: ['anonymous', 'user', 'service'],
          subject: { transports: ['http'] },
          when: (ctx: { principal: { ref?: { resolver: string } | null } }) =>
            ctx.principal.ref?.resolver !== 'core.module',
          actions: ['*'],
          reason:
            "Actions are called through Trail's own routes, never over the general endpoints.",
        },
        {
          // R1: a key reads the API through its own endpoints only. The host resolves a key under `http`,
          // and the dashboard's routes reuse that session over `web`, so the line is drawn on `web`. Timers
          // run as their module's service principal, which is not a key, so they are left out.
          id: 'trail.noApiKeyOnTheDashboard',
          module: 'app',
          effect: 'deny',
          principal: 'user',
          subject: { transports: ['web'] },
          when: (ctx: { principal: { via?: string } }) => ctx.principal.via === 'api-keys.key',
          actions: ['*'],
          reason: 'An API key is not accepted by the dashboard routes; they take the session.',
        },
        {
          // The address of a passkey link is public (the link is the authority), so the line is drawn here:
          // only the link routes of the dashboard call it, never a general endpoint, the agents' or the operator.
          id: 'trail.noAddressOfLinkOffRoutes',
          module: 'app',
          effect: 'deny',
          principal: ['anonymous', 'user', 'service', 'operator'],
          subject: { transports: ['http', 'mcp', 'ops'] },
          actions: ['people.addressOfLink'],
          reason: "The address of a passkey link is answered by Trail's link routes only.",
        },
      ],
    },
  });
