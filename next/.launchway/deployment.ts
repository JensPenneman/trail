import { postgresAdapter } from '@keelwerk/adapter-postgres';
import { byHostname, defineDeployment, env, secret } from '@keelwerk/core';
import { ledgerFile } from '@keelwerk/core/ledger';
import { schemaPlanner } from '@keelwerk/data';
import { erasure, retention } from '@keelwerk/events';
import { httpHost } from '@keelwerk/transport-http';
import { tracksDuties } from '../apps/trail/duties/tracks-duties.ts';
import { trailOf } from '../apps/trail/src/trail-of.ts';
import { trustedProxiesOf } from '../apps/trail/src/trusted-proxies.ts';

/**
 * The shadow's deployment for an environment (the process's own, below; a test or the ops program
 * passes its own). Every start provisions the control namespace, which only the database's owner
 * may do, so every process holds the owner's url beside the application role's (which owns nothing
 * and runs every unit): without it a start on PostgreSQL refuses.
 */
export const deploymentOf = (variables: Readonly<Record<string, string | undefined>>) =>
  defineDeployment({
    apps: [trailOf(variables)],
    infrastructure: [
      postgresAdapter(
        variables.KEELWERK_OWNER_URL === undefined
          ? {}
          : { ownerUrl: variables.KEELWERK_OWNER_URL },
      ),
      schemaPlanner(),
      httpHost({
        // Production's mirror posts payloads of up to 6 MiB inside a JSON string: up to 12 MiB of body.
        maxBodyBytes: 13_631_488,
        // The edge's network: only a peer in it may name the client address (X-Forwarded-For).
        trustedProxies: trustedProxiesOf(variables),
        listen: {
          port: Number(variables.PORT ?? 3000),
          hostname: variables.KEELWERK_HOST ?? '127.0.0.1',
        },
      }),
      ledgerFile({ path: variables.KEELWERK_LEDGER ?? '/var/lib/keelwerk/ledger/ledger.log' }),
      // Runs the erasures of personal data (`core.eraseSubject`); without it none ever finishes. An erasure
      // that fails is tried again at each poll and appends its record to the ledger each time (506 bytes
      // a try, the security review's figure): at the default of 1 second that is 1.3 GB a month, at 60 seconds 22 MB.
      erasure({ pollMs: 60_000 }),
      // Carries out production's deletions and erasure requests every 10 minutes, with nobody present.
      tracksDuties(),
      // Removes what only grows: finished receipts past their window (one for each message of the mirror and
      // each heartbeat), receipt change records and job history of 7 days, expired stream tickets. Its defaults.
      retention(),
    ],
    control: { adapter: 'postgres', url: env('KEELWERK_CONTROL_URL') },
    placements: {
      default: { adapter: 'postgres', url: env('KEELWERK_DATA_URL'), strategy: 'shared-tables' },
    },
    // Production sends no tenant header: the host name decides (T28 makes the domains).
    tenantResolution: [byHostname()],
    keys: { masterKey: secret('KEELWERK_MASTER_KEY') },
  });

export default deploymentOf(process.env);
