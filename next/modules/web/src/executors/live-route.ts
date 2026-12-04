import type { WebSettings } from '../read-settings.ts';
import { identityOf } from './identity-of.ts';

/** `GET /api/health/live`: the process only, never the stores (the container's check must not flap when PostgreSQL restarts). */
export const liveRoute = (settings: WebSettings) => (): Response =>
  Response.json({ status: 'ok', ...identityOf(settings) });
