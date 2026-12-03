import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Runs the docker command line with the given arguments (and, if given, this environment) and answers what
 * it printed. `input` goes to its standard input; a `timeout` in milliseconds ends the command by a
 * signal when it runs longer, and the call fails.
 */
export const docker = async (
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
  { input, timeout }: { input?: string; timeout?: number } = {},
) => {
  const call = run('docker', [...args], {
    ...(env === undefined ? {} : { env }),
    ...(timeout === undefined ? {} : { timeout }),
  });
  if (input !== undefined) call.child.stdin?.end(input);
  return (await call).stdout.trim();
};

/** What a container printed, standard output and error together (a server that logs every statement prints a lot). */
export const dockerLogs = async (container: string) => {
  const { stdout, stderr } = await run('docker', ['logs', container], {
    maxBuffer: 512 * 1024 * 1024,
  });
  return stdout + stderr;
};
