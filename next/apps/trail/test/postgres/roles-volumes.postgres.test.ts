import { expect, inject, test } from 'vitest';
import { runRoles } from './roles.ts';

test('a run of the roles service holds no volume at all: where the image declares one, for the cluster’s directory, the compose file mounts a tmpfs', async () => {
  const run = await runRoles(inject('postgres'));
  expect(run.code, run.output).toBe(0);
  expect(run.volumes).toEqual([]);
});
