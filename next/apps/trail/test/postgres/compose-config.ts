import { inject } from 'vitest';
import { type ComposeConfig, textOf } from './compose-rules.ts';
import { composeConfig } from './roles.ts';

/** The compose file's text without its comments, and its configuration as `docker compose config` prints it (made-up passwords). */
export const text = textOf(new URL('../../../../.launchway/compose.yaml', import.meta.url));
export const config = (await composeConfig(inject('postgres').passwords)) as ComposeConfig;
/** A member of a configuration under the name `docker compose config` prints it by. */
export const member = (name: string, value: unknown) => Object.fromEntries([[name, value]]);

/** The shadow's configuration with one change: a service gets `extra`. */
export const changed = (name: string, extra: object): ComposeConfig => ({
  ...config,
  services: {
    ...config.services,
    [name]: { ...config.services[name], ...extra },
  },
});

/** The configuration with one variable of a service set to `value`. */
export const withVariable = (name: string, variable: string, value: string) =>
  changed(name, {
    environment: { ...config.services[name]?.environment, ...member(variable, value) },
  });
