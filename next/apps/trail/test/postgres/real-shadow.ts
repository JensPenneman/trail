import { randomBytes } from 'node:crypto';
import { postgresAdapter } from '@keelwerk/adapter-postgres';
import { inject } from 'vitest';
import { useSeededShadow } from '../support/upload-kit.ts';
import { psql } from './psql.ts';

/**
 * `useSeededShadow` on the PostgreSQL server of the run: each shadow gets a database of its own,
 * owned by the owner role (which applies the schema), and runs as the application role.
 */
export function useRealShadow() {
  const server = inject('postgres');
  const { seeded } = useSeededShadow();
  return async (device?: Parameters<typeof seeded>[0]) => {
    const database = `shadow_${randomBytes(6).toString('hex')}`;
    await psql(server.containerId, `create database ${database} owner trail_owner`);
    const url = (role: string, password: string) =>
      `postgres://${role}:${password}@127.0.0.1:${server.port}/${database}`;
    return seeded(device, {
      external: {
        factory: postgresAdapter({ ownerUrl: url('trail_owner', server.passwords.owner) }),
        url: url('trail_app', server.passwords.app),
      },
    });
  };
}
