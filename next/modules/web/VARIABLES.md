# The variables of production Trail's configuration, and what became of each

Source: `apps/api/src/config/loadConfig.ts` and `envSchema.ts` of production Trail (60 names). Nothing here
says which of them a deployment sets. "Read by" names the unit of the new Trail that reads the variable.

## Carried

- PUBLIC_URL: read by `web` (U01a). The origin the dashboard is served at; required. The operator command
  `sign-in-link` (U05) takes the origin of its link from it. The operator command `relying-party` (PA1) takes
  the host and the one origin of the passkeys' relying party from it, and TRAIL_TENANT_DOMAIN names the tenant.
- ADDITIONAL_ORIGINS: read by `web` (U01a). More origins the API accepts.
- TRUST_PROXY: read by `.launchway/deployment.ts` (U01a) as `TRAIL_TRUSTED_PROXIES`. CIDR ranges only, never
  a host, `true`, a hop count or `loopback`.
- INGEST_BASE_URL: read by `web` (U01a). Default PUBLIC_URL.
- MAP_STYLE_LIGHT, MAP_STYLE_DARK: read by `web` (U01a). The external styles.
- MAP_STYLE_SATELLITE, MAP_STYLE_SATELLITE_ATTRIBUTION: read by `web` (U01a). A style address, or a raster
  template with its credit.
- LIVE_WINDOW_MINUTES, STALE_AFTER_HOURS: read by `web` (U01a). The thresholds of `/api/config`.
- APP_VERSION, GIT_SHA, BUILD_TIME: read by `web` (U01a). The build that `/api/config` and the health answers
  report. The unit's text lists them under neither heading; they are carried because the contract has the
  fields.
- MAP_CONNECT_SRC: read by `web` (U01b). The map's outside origins in the content security policy (origins only, no path); unset: OpenFreeMap's.
- DEFAULT_TIMEZONE: read by `people` (U05).
- MCP_ALLOWED_ORIGINS: read by nothing under `next/`. The MCP endpoint's allowed origins come from PUBLIC_URL
  and ADDITIONAL_ORIGINS (`web`, `next/modules/web/src/read-settings.ts`).
- DATA_ACCESS_RETENTION_DAYS: read by `access` (U17a).
- SESSION_TTL_DAYS: module-auth's configuration.

## Not carried

- PROCESSING_ROLE, PROCESSING_METRICS_PORT, PROCESSING_TEST_STALL, PROCESSING_ENABLED,
  PROCESSING_OVERPASS_URL, PROCESSING_OVERPASS_DAILY_MB, PROCESSING_OSM_TTL_DAYS, PROCESSING_MAX_ACCURACY_M,
  PROCESSING_STOP_MIN_S, PROCESSING_PASS_MAX_POINTS, PROCESSING_PASS_MAX_SPAN_HOURS, PROCESSING_RAIL_ALIGN,
  PROCESSING_CORRECTION_WAIT_MS: tuning of the pass, code constants at production's defaults (the role is the
  host's `all`).
- RATE_LIMIT_AUTH_PER_MINUTE, RATE_LIMIT_API_PER_MINUTE, RATE_LIMIT_INGEST_PER_MINUTE,
  RATE_LIMIT_INGEST_SINGLE_PER_MINUTE, RATE_LIMIT_INGEST_FAILED_PER_10_MINUTES, RATE_LIMIT_TOKEN_PER_MINUTE,
  RATE_LIMIT_TOKEN_FAILED_PER_10_MINUTES, RATE_LIMIT_PUBLIC_SHARE_PER_MINUTE, RATE_LIMIT_MAP_PER_MINUTE: code
  constants at production's defaults (the API's 600 a minute is in `web`).
- MAP_DATA_REGIONS, MAP_DATA_REGISTRY, MAP_DATA_REGISTRY_TOKEN, MAP_DATA_DIR, MAP_DATA_REFRESH_DAYS,
  MAP_DATA_MAX_GB: map data, U35a.
- MAP_BASEMAP, MAP_BASEMAP_REGION, MAP_BASEMAP_FALLBACK: the own basemap, U36.
- ALERT_NTFY_URL, ALERT_NTFY_TOKEN: alerts, U35b.
- SIGNUP_ALLOWLIST: sign-up of others, U32.
- DATABASE_URL: the deployment's `KEELWERK_*_URL` variables take its place.
- NODE_ENV, LOG_LEVEL, LOAD_TEST, LAUNCHWAY_ENVIRONMENT: runtime, the image and the host decide.
- PORT, HOST: runtime; the deployment reads `PORT` and `KEELWERK_HOST`.
- WEB_DIST_DIR: read by `web` (U01b). The directory of the dashboard's build, listed once at the start; the image sets it (`/app/web`), a
  program without it serves no dashboard. A directory without `index.html` stops the start.

## Names of the old deployment file (`deploy/compose.yaml`)

The same rule: nothing here says which of them a deployment sets.

- POSTGRES_PASSWORD: carried. The new compose file takes it for the database's superuser (the app's own roles
  have their own passwords).
- TRUST_PROXY: carried as `TRAIL_TRUSTED_PROXIES`; PUBLIC_URL, ADDITIONAL_ORIGINS: carried (all above).
- BACKUP_DIR, BACKUP_HOUR, BACKUP_KEEP_DAYS, BACKUP_KEEP_MONTHS, BACKUP_KEEP_YEARS, BACKUP_ON_START: not carried
  by U01a. They belong to the old backup service; the new one is U19.
- TZ: not carried. It set the old backup service's clock (U19 decides its own); the app's time zones are the
  people's (`DEFAULT_TIMEZONE`, U05).
- COMPOSE_PROFILES: not carried. It switched the old backup service on; the new compose file has no profiles.
- TRAIL_DB_VOLUME: not carried. The new compose file names its own volume (`trail-next-db`).
- TRAIL_IMAGE, PREDEPLOY_DUMP, LAUNCHWAY_PUBLIC_URL, LAUNCHWAY_COMMIT_SHA_SHORT: not carried. The old file's
  local-run and pre-update-dump switches and the platform's own names; the new file tags its image with
  `LAUNCHWAY_COMMIT_SHA_SHORT` and passes it as `GIT_SHA`.
