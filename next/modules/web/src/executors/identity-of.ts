import process from 'node:process';
import type { WebSettings } from '../read-settings.ts';

/** What the health answers say of the running build. */
export const identityOf = (settings: WebSettings) => ({
  version: settings.build.version,
  commit: settings.build.commit,
  uptimeS: Math.round(process.uptime()),
});
