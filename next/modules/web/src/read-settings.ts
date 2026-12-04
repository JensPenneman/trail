import { z } from 'zod';
import { bracedTokens } from './braced-tokens.ts';
import { normaliseOrigin } from './normalise-origin.ts';
import { SettingsError } from './settings-error.ts';
import { withoutTrailingSlashes } from './without-trailing-slashes.ts';

type SatelliteStyle =
  | { readonly kind: 'style'; readonly url: string }
  | { readonly kind: 'raster'; readonly tiles: string; readonly attribution: string };

const origin = z
  .string({ error: (issue) => (issue.input === undefined ? 'is required' : undefined) })
  .transform((value, context) => {
    const normal = normaliseOrigin(value);
    if (normal === undefined) {
      context.addIssue({
        code: 'custom',
        message: `"${value}" is not an origin like https://trail.example.com (no path)`,
      });
      return z.NEVER;
    }
    return normal;
  });
const httpUrl = z.url({ protocol: /^https?$/ });
/** Whether an origin can stand in a content security policy as one source: no separator or quote of the policy's syntax. */
const isSource = (origin: string) => ![...origin].some((char) => ';,\'" \t\r\n'.includes(char));
/** An address of the map whose origin goes into the content security policy. */
const mapUrl = httpUrl.refine(
  (value) => isSource(new URL(value).origin),
  'has an origin that cannot stand in a content security policy',
);
/** An origin a content security policy may name: http, https, ws or wss, and nothing after the host (no path, no trailing `/`). */
const sourceOrigin = z.string().refine((value) => {
  const url = URL.parse(value);
  return (
    url !== null &&
    ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) &&
    url.origin === value &&
    isSource(value)
  );
}, 'is not an origin like https://tiles.example.com (no path, no trailing slash)');
const whole = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const commaList = z.string().transform((value) =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0),
);

/** What MapLibre fills in for a tile: a template with anything else would reach the server as it is. */
const placeholders = ['{z}', '{x}', '{y}'];

/** The imagery setting: a style address, or the template of raster tiles with the provider's credit; or why it cannot be used. */
function satelliteOf(
  url: string | undefined,
  attribution: string | undefined,
): { style?: SatelliteStyle; problem?: [variable: string, message: string] } {
  if (url === undefined) return {};
  if (!url.includes('{')) return { style: { kind: 'style', url } };
  const unknown = bracedTokens(url).filter((token) => !placeholders.includes(token));
  if (unknown.length > 0) {
    return {
      problem: [
        'MAP_STYLE_SATELLITE',
        `${unknown.join(', ')} is not filled in; a tile URL template takes {z}, {x} and {y} only`,
      ],
    };
  }
  const missing = placeholders.filter((placeholder) => !url.includes(placeholder));
  if (missing.length > 0) {
    return { problem: ['MAP_STYLE_SATELLITE', `a tile URL template needs ${missing.join(', ')}`] };
  }
  if (attribution === undefined) {
    return {
      problem: [
        'MAP_STYLE_SATELLITE_ATTRIBUTION',
        'is required with a tile URL template: the credit the imagery provider asks for',
      ],
    };
  }
  return { style: { kind: 'raster', tiles: url, attribution } };
}

export type Variables = Readonly<Record<string, string | undefined>>;

/** What the web module reads of the environment (names as production Trail's configuration has them). */
export interface WebSettings {
  readonly publicUrl: string;
  readonly allowedOrigins: readonly string[];
  readonly ingestUrls: {
    readonly overland: string;
    readonly owntracks: string;
    readonly osmand: string;
  };
  readonly mapStyles: {
    readonly light: string;
    readonly dark: string;
    readonly satellite: SatelliteStyle | undefined;
  };
  /** The outside origins of the map's styles and tiles, when the setting names them. */
  readonly mapConnect: readonly string[] | undefined;
  readonly thresholds: { readonly liveMinutes: number; readonly staleHours: number };
  readonly build: {
    readonly version: string;
    readonly commit: string;
    readonly builtAt: string | null;
  };
}

/**
 * Reads the web module's settings from the environment, or throws a {@link SettingsError} that
 * lists every problem. An empty value means "not set", so the default applies.
 */
export function readSettings(variables: Variables): WebSettings {
  const issues: string[] = [];
  const read = <T>(name: string, schema: z.ZodType<T>, standIn: T): T => {
    const raw = variables[name];
    const parsed = schema.safeParse(raw === undefined || raw.trim() === '' ? undefined : raw);
    if (parsed.success) return parsed.data;
    const [issue] = parsed.error.issues;
    issues.push(`${name}: ${issue?.message ?? 'is invalid'}`);
    return standIn;
  };
  const publicUrl = read('PUBLIC_URL', origin, '');
  const additional = read('ADDITIONAL_ORIGINS', commaList.pipe(z.array(origin)).default([]), []);
  const ingestAddress = read('INGEST_BASE_URL', httpUrl.optional(), undefined);
  const attribution = read(
    'MAP_STYLE_SATELLITE_ATTRIBUTION',
    z.string().trim().max(300).optional(),
    undefined,
  );
  const satellite = satelliteOf(
    read('MAP_STYLE_SATELLITE', mapUrl.optional(), undefined),
    attribution,
  );
  if (satellite.problem !== undefined)
    issues.push(`${satellite.problem[0]}: ${satellite.problem[1]}`);
  const ingestBase = withoutTrailingSlashes(ingestAddress ?? publicUrl);
  const builtAt = read('BUILD_TIME', z.iso.datetime({ offset: true }).optional(), undefined);
  const settings: WebSettings = {
    publicUrl,
    allowedOrigins: [...new Set([publicUrl, ...additional])],
    ingestUrls: {
      overland: `${ingestBase}/api/overland`,
      owntracks: `${ingestBase}/api/owntracks`,
      osmand: `${ingestBase}/api/osmand`,
    },
    mapStyles: {
      light: read(
        'MAP_STYLE_LIGHT',
        mapUrl.default('https://tiles.openfreemap.org/styles/liberty'),
        '',
      ),
      dark: read('MAP_STYLE_DARK', mapUrl.default('https://tiles.openfreemap.org/styles/dark'), ''),
      satellite: satellite.style,
    },
    mapConnect: read(
      'MAP_CONNECT_SRC',
      commaList.pipe(z.array(sourceOrigin)).optional(),
      undefined,
    ),
    thresholds: {
      liveMinutes: read('LIVE_WINDOW_MINUTES', whole(1, 1440).default(15), 15),
      staleHours: read('STALE_AFTER_HOURS', whole(1, 720).default(12), 12),
    },
    build: {
      version: read('APP_VERSION', z.string().default('0.0.0'), ''),
      commit: read('GIT_SHA', z.string().default('dev'), ''),
      builtAt: builtAt === undefined ? null : new Date(builtAt).toISOString(),
    },
  };
  if (issues.length > 0) throw new SettingsError(issues);
  return settings;
}
