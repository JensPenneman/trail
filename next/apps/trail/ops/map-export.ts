import process from 'node:process';
import { exportClient } from './export-connection.ts';
import { runMapExport } from './run-map-export.ts';

/** The map export program: `node apps/trail/ops/map-export.ts --out <path>`; the connection is `exportClient`'s. */
process.exitCode = await runMapExport(
  process.argv.slice(2),
  (text) => process.stdout.write(`${text}\n`),
  async () => {
    const client = exportClient();
    await client.connect();
    return client;
  },
);
