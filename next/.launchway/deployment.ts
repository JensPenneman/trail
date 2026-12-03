import { postgresAdapter } from '@keelwerk/adapter-postgres';
import { byHostname, defineDeployment, env, secret } from '@keelwerk/core';
import { ledgerFile } from '@keelwerk/core/ledger';
import { schemaPlanner } from '@keelwerk/data';
import { erasure } from '@keelwerk/events';
import { httpHost } from '@keelwerk/transport-http';
import { tracksDuties } from '../apps/trail/duties/tracks-duties.ts';
import { trail } from '../apps/trail/src/app.ts';

/**
 * The shadow's deployment for an environment (the process's own, below; a test or the ops program
 * passes its own). Every start provisions the control namespace, which only the database's owner
 * may do, so every process holds the owner's url beside the application role's (which owns nothing
 * and runs every unit): without it a start on PostgreSQL refuses.
 */
export const deploymentOf = (variables: Readonly<Record<string, string | undefined>>) =>
  defineDeployment({
    apps: [trail],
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
        listen: {
          port: Number(variables.PORT ?? 3000),
          hostname: variables.KEELWERK_HOST ?? '127.0.0.1',
        },
      }),
      ledgerFile({ path: variables.KEELWERK_LEDGER ?? '/var/lib/keelwerk/ledger/ledger.log' }),
      // Runs the erasures of personal data (`core.eraseSubject`); without it none ever finishes.
      erasure(),
      // Carries out production's deletions and erasure requests every 10 minutes, with nobody present.
      tracksDuties(),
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
