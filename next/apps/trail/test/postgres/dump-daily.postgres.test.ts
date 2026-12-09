import { describe, expect, inject, test } from 'vitest';
import { docker, dockerLogs } from './docker.ts';
import { makeVolume, startDaily } from './dump-run.ts';

// The `backup` service of the compose file, in daily mode, run as the file has it (its restart policy and
// hardening) against a database that does not answer: its failed try is printed, and the container keeps running.
const server = inject('postgres');
const owner = inject('owner');

describe('the daily dump when a try fails', () => {
  test('the failed line appears, and some seconds later the service still runs and was never restarted', async () => {
    const volumes = {
      backups: await makeVolume(owner, `dumps-daily-backups-${owner}`),
      ledger: await makeVolume(owner, `dumps-daily-ledger-${owner}`),
    };
    const id = await startDaily(server, volumes, {
      settings: [
        ['BACKUP_NOW', '20261204T030000Z'],
        ['PGPORT', '1'],
      ],
    });
    try {
      await new Promise((done) => setTimeout(done, 8_000));
      expect(await dockerLogs(id)).toContain('{"dump":"failed","step":"dump"}');
      expect(
        await docker(['inspect', '--format', '{{.State.Running}} {{.RestartCount}}', id]),
      ).toBe('true 0');
    } finally {
      await docker(['rm', '--force', '--volumes', id]);
    }
  }, 30_000);
});
