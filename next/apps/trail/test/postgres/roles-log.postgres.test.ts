import { expect, inject, test } from 'vitest';
import { docker, dockerLogs } from './docker.ts';
import { psqlAs } from './psql-as.ts';
import { runRoles } from './roles.ts';
import { startServer, stopServer } from './server.ts';

test('with the server logging every statement, roles leaves no password in its log, in what the container printed or in its command, whether it succeeds or fails', async () => {
  // statement logging is on for the server: only roles' own switch keeps a password out of the log
  const server = await startServer(inject('owner'), inject('guard'), 1, [
    '-c',
    'log_statement=all',
  ]);
  const { containerId, passwords } = server;
  try {
    const asSuperuser = (sql: string) =>
      psqlAs(containerId, 'postgres', passwords.superuser, 'postgres', sql);
    const marker = 'made-up-marker-of-the-log';
    expect((await asSuperuser(`select '${marker}'`)).code).toBe(0);
    expect(await dockerLogs(containerId)).toContain(marker);
    const succeeded = await runRoles(server);
    expect(succeeded.code).toBe(0);
    // from now on a statement that changes a role fails: the one with the password is the first
    expect(
      (await asSuperuser('alter database postgres set default_transaction_read_only = on')).code,
    ).toBe(0);
    const failed = await runRoles(server);
    expect(failed.code).not.toBe(0);
    expect(failed.output).toMatch(/read-only transaction/);
    // the same failure without the protections of roles shows a password in the server's log
    const control = 'made-up-password-of-the-control';
    expect((await asSuperuser(`alter role trail_owner password '${control}'`)).code).not.toBe(0);
    const log = await dockerLogs(containerId);
    expect(log).toContain(control);
    for (const password of [passwords.superuser, passwords.owner, passwords.app]) {
      expect(log).not.toContain(password);
      for (const run of [succeeded, failed]) {
        expect(run.output).not.toContain(password);
        expect(run.cmd.join(' ')).not.toContain(password);
      }
    }
    expect(
      await docker(['inspect', '--format', '{{json .Config.Cmd}}', containerId]),
    ).not.toContain(passwords.owner);
  } finally {
    await stopServer(containerId);
  }
});
