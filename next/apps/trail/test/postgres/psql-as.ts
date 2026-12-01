import { execFile } from 'node:child_process';
import { env as hostEnv } from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Runs statements through psql inside the server's container as a role, with its password in the environment of the command; answers the exit code and what was printed (standard error with it: a refusal is read there). */
export async function psqlAs(
  containerId: string,
  role: string,
  password: string,
  database: string,
  sql: string,
) {
  try {
    const { stdout, stderr } = await run(
      'docker',
      [
        'exec',
        '--env',
        'PGPASSWORD',
        containerId,
        'psql',
        '-X',
        '-At',
        '-h',
        '127.0.0.1',
        '-U',
        role,
        '-d',
        database,
        '-c',
        sql,
      ],
      { env: Object.fromEntries([...Object.entries(hostEnv), ['PGPASSWORD', password]]) },
    );
    return { code: 0, printed: stdout + stderr };
  } catch (error) {
    const [code, stdout, stderr] = ['code', 'stdout', 'stderr'].map((name) =>
      Reflect.get(error as object, name),
    );
    return { code: Number(code), printed: String(stdout) + String(stderr) };
  }
}
