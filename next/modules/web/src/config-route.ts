import type { WebSettings } from './read-settings.ts';

/**
 * `GET /api/config`: the public runtime configuration of the dashboard (no secret). The map draws
 * the external styles until the server has a basemap of its own.
 */
export const configRoute = (settings: WebSettings) => (): Response =>
  Response.json({
    appName: 'Trail',
    version: settings.build.version,
    commit: settings.build.commit,
    builtAt: settings.build.builtAt,
    publicUrl: settings.publicUrl,
    ingestUrl: settings.ingestUrls.overland,
    ingestUrls: settings.ingestUrls,
    mapStyles: {
      light: settings.mapStyles.light,
      dark: settings.mapStyles.dark,
      ...(settings.mapStyles.satellite === undefined
        ? {}
        : { satellite: settings.mapStyles.satellite }),
      basemap: 'external',
    },
    thresholds: settings.thresholds,
    features: { alerts: false },
  });
