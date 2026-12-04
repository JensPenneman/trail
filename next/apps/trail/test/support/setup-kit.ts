import { inProcess } from '../../duties/call.ts';
import { setupLines } from './setup-lines.ts';
import { type Shadow, key as shadowKey, mirrorKeyId as shadowKeyId } from './start-shadow.ts';
import { tenantDomain } from './tenant-domain.ts';

/** The settings the shadow's backend was made with: the key and key id of the tests' own start. */
export const settings: Record<string, string | undefined> = Object.fromEntries([
  ['MIRROR_KEY', shadowKey],
  ['MIRROR_KEY_ID', shadowKeyId],
  ['TRAIL_TENANT_DOMAIN', tenantDomain],
]);

/** The setup program on the shadow's own runtime as its operator, or (none) on a start that may not happen. */
export const setup = (env: Record<string, string | undefined>, shadow?: Shadow) =>
  setupLines(env, {
    start: async () => {
      if (shadow === undefined) throw new Error('This run starts no runtime.');
      const call = inProcess(shadow.runtime.invoker, shadow.runtime.app.registry, 'setup');
      return { call, stop: async () => {} };
    },
  });

/** A refusal: exit 1, nothing on the output, one line with the code on the error stream. */
export const refused = (code: string) => ({
  code: 1,
  printed: [],
  errors: [JSON.stringify({ code })],
});

/** The settings with some of them changed. */
export const given = (...changes: [string, string][]) => ({
  ...settings,
  ...Object.fromEntries(changes),
});

/** The test's own operator on the shadow. */
export const operatorOf = (current: Shadow) =>
  inProcess(current.runtime.invoker, current.runtime.app.registry, 'test');

/** What setup may change: the backends and the tenants as the control store lists them, without their versions and times (each entry of an operator moves a tenant's, which every program records). */
export const stateOf = async (current: Shadow) => {
  const call = operatorOf(current);
  return Promise.all(
    ['core.backend.query', 'core.tenant.query'].map(async (action) =>
      (
        (await call(action, { includeArchived: true }, {})) as {
          items: Record<string, unknown>[];
        }
      ).items.map(({ version: _version, updatedAt: _updatedAt, ...rest }) => rest),
    ),
  );
};

/** The names of the backends. */
export const backendNames = async (current: Shadow) =>
  (
    (await operatorOf(current)('core.backend.query', {}, {})) as { items: { name: string }[] }
  ).items.map((backend) => backend.name);

/** The state a first run leaves when it ends after its first call: the backend `trail` made with `config`, no tenant holds the domain. */
export async function leftBackend(current: Shadow, config: object) {
  const call = operatorOf(current);
  const [existing] = (
    (await call('core.backend.query', {}, {})) as { items: { placement: string }[] }
  ).items;
  await call(
    'core.backend.create',
    { name: 'trail', app: 'trail', placement: existing?.placement, config },
    {},
  );
  await call(
    'core.tenant.update',
    { id: current.runtime.tenants.acme.id, patch: { domains: ['another-app'] } },
    {},
  );
}
