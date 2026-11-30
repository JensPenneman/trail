import { postgresAdapter } from '@keelwerk/adapter-postgres';
import { byHostname, defineDeployment, env, secret } from '@keelwerk/core';
import { ledgerFile } from '@keelwerk/core/ledger';
import { schemaPlanner } from '@keelwerk/data';
import { erasure } from '@keelwerk/events';
import { httpHost } from '@keelwerk/transport-http';
import { trail } from '../apps/trail/src/app.ts';

const deployment = defineDeployment({
  apps: [trail],
  infrastructure: [
    postgresAdapter(),
    schemaPlanner(),
    httpHost({
      // Production's mirror posts payloads of up to 6 MiB inside a JSON string: up to 12 MiB of body.
      maxBodyBytes: 13_631_488,
      listen: {
        port: Number(process.env.PORT ?? 3000),
        hostname: process.env.KEELWERK_HOST ?? '127.0.0.1',
      },
    }),
    ledgerFile({ path: process.env.KEELWERK_LEDGER ?? '/var/lib/keelwerk/ledger/ledger.log' }),
    // Runs the erasures of personal data (`core.eraseSubject`); without it none ever finishes.
    erasure(),
  ],
  control: { adapter: 'postgres', url: env('KEELWERK_CONTROL_URL') },
  placements: {
    default: { adapter: 'postgres', url: env('KEELWERK_DATA_URL'), strategy: 'shared-tables' },
  },
  // Production sends no tenant header: the host name decides (T28 makes the domains).
  tenantResolution: [byHostname()],
  keys: { masterKey: secret('KEELWERK_MASTER_KEY') },
});

export default deployment;
