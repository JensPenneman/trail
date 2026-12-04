import type { CallWith } from '../duties/call.ts';

interface Row {
  readonly id: string;
  readonly name: string;
  readonly backendId?: string;
}

/**
 * Archives the tenants an earlier proof left active (one that was ended before it could archive its
 * own: killed, or stopped by the system): each a tenant named `proof` whose backend is named
 * `proof-<number>`, as the proof makes them, and never the real tenant. A proof does not run beside
 * another proof: the one that starts takes whatever it finds of that name for a leftover.
 */
export async function archiveLeftovers(call: CallWith, realId: string): Promise<void> {
  const query = (action: string, input: object) =>
    call(action, input, {}) as Promise<{ items: Row[] }>;
  const tenants = (await query('core.tenant.query', {})).items;
  const backends = (await query('core.backend.query', { includeArchived: true })).items;
  const proofBackends = new Set(
    backends.filter((backend) => /^proof-\d+$/.test(backend.name)).map((backend) => backend.id),
  );
  for (const tenant of tenants) {
    const leftover =
      tenant.id !== realId &&
      tenant.name === 'proof' &&
      tenant.backendId !== undefined &&
      proofBackends.has(tenant.backendId);
    if (leftover) await call('core.tenant.archive', { id: tenant.id }, {});
  }
}
