import process from 'node:process';
import { exportClient } from './export-connection.ts';
import { runExport } from './run-export.ts';

/** The export program: `node apps/trail/ops/export.ts --out <path>`; the connection is `exportClient`'s. */
process.exitCode = await runExport(
  process.argv.slice(2),
  (text) => process.stdout.write(`${text}\n`),
  async () => {
    const client = exportClient();
    await client.connect();
    return client;
  },
);
