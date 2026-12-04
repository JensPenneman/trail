import type { WebSettings } from '../read-settings.ts';

/** Where OpenFreeMap's styles load their tiles, fonts and sprites from (`MAP_CONNECT_SRC` unset). */
const openFreeMap = 'https://tiles.openfreemap.org';

/**
 * The outside origins the map may load from: those `MAP_CONNECT_SRC` lists (OpenFreeMap's when it
 * is unset), the two styles' and the imagery's own. They come from the settings alone.
 */
export function mapOrigins(settings: WebSettings): string[] {
  const { light, dark, satellite } = settings.mapStyles;
  const imagery =
    satellite === undefined ? [] : [satellite.kind === 'style' ? satellite.url : satellite.tiles];
  return [
    ...new Set([
      ...(settings.mapConnect ?? [openFreeMap]),
      ...[light, dark, ...imagery].map((address) => new URL(address).origin),
    ]),
  ];
}
