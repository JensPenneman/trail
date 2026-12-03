import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Runs the docker command line with the given arguments (and, if given, this environment) and answers what it printed. */
export const docker = async (args: readonly string[], env?: NodeJS.ProcessEnv) =>
  (await run('docker', [...args], env === undefined ? {} : { env })).stdout.trim();

/** What a container printed, standard output and error together. */
export const dockerLogs = async (container: string) => {
  const { stdout, stderr } = await run('docker', ['logs', container]);
  return stdout + stderr;
};
