import { docker } from './docker.ts';

/** Runs statements as the server's superuser, inside the container. */
export const psql = (containerId: string, ...statements: string[]) =>
  docker(
    'exec',
    containerId,
    'psql',
    '-U',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    ...statements.flatMap((statement) => ['-c', statement]),
  );
