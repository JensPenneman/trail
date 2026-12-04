import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Source } from '../../ops/run-export.ts';

const prefix = '0197a0c4-5e1b-7d2f-8a3b-0000000001';

/** The tables of the current app's database that the export reads, with the types of its columns. */
export const oldSchema = `
CREATE TABLE users (id uuid PRIMARY KEY, email text NOT NULL, display_name text NOT NULL,
  is_admin boolean NOT NULL DEFAULT false, timezone text NOT NULL,
  preferences jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE devices (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users (id),
  name text NOT NULL, source text NOT NULL DEFAULT 'overland', device_key text NOT NULL,
  token_hash text NOT NULL UNIQUE, token_hint text NOT NULL,
  alerts_enabled boolean NOT NULL DEFAULT true, last_seen_at timestamptz,
  last_recorded_at timestamptz, last_lat double precision, last_lon double precision,
  last_accuracy real, last_speed real, last_altitude real, last_course real, last_motion text[],
  battery_level real, battery_state text, battery_recorded_at timestamptz, live_trip jsonb,
  points_total bigint NOT NULL DEFAULT 0, pending_settings text, settings_applied_at timestamptz);
CREATE TABLE locations (device_id uuid NOT NULL REFERENCES devices (id),
  recorded_at timestamptz NOT NULL, lat double precision NOT NULL, lon double precision NOT NULL,
  altitude real, speed real, course real, horizontal_accuracy real, vertical_accuracy real,
  speed_accuracy real, course_accuracy real, motion text[] NOT NULL DEFAULT '{}',
  battery_level real, battery_state text, wifi text, extra jsonb,
  PRIMARY KEY (device_id, recorded_at));
CREATE TABLE visits (device_id uuid NOT NULL REFERENCES devices (id),
  recorded_at timestamptz NOT NULL, arrived_at timestamptz, departed_at timestamptz,
  lat double precision NOT NULL, lon double precision NOT NULL, horizontal_accuracy real,
  extra jsonb, PRIMARY KEY (device_id, recorded_at));
CREATE TABLE trips (device_id uuid NOT NULL REFERENCES devices (id),
  started_at timestamptz NOT NULL, ended_at timestamptz NOT NULL, mode text NOT NULL,
  distance_m double precision, duration_s double precision, steps integer,
  stopped_automatically boolean NOT NULL DEFAULT false, start_location jsonb, end_location jsonb,
  extra jsonb, PRIMARY KEY (device_id, started_at));
CREATE TABLE device_events (device_id uuid NOT NULL REFERENCES devices (id),
  recorded_at timestamptz NOT NULL, action text NOT NULL, lat double precision,
  lon double precision, extra jsonb, PRIMARY KEY (device_id, recorded_at, action));
CREATE TABLE ingest_rejects (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES devices (id), received_at timestamptz NOT NULL,
  reason text NOT NULL, record jsonb);
CREATE TABLE ingest_log (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES devices (id), received_at timestamptz NOT NULL,
  source text NOT NULL DEFAULT 'overland', records integer NOT NULL, locations integer NOT NULL,
  duplicates integer NOT NULL, visits integer NOT NULL, trips integer NOT NULL,
  events integer NOT NULL, rejected integer NOT NULL, duration_ms integer NOT NULL,
  user_agent text);
CREATE TABLE mode_overrides (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES devices (id), kind text NOT NULL, from_at timestamptz NOT NULL,
  to_at timestamptz, mode text NOT NULL, source text NOT NULL, created_at timestamptz NOT NULL,
  revoked_at timestamptz);
`;

/** The made-up people, devices and tokens of the old database (ids of the form the new app takes). */
export const oldPeople = [`${prefix}01`, `${prefix}02`];
export const oldDevices = [
  { id: `${prefix}11`, person: oldPeople[0] as string, token: 'trl_made-up-token-alpha' },
  { id: `${prefix}12`, person: oldPeople[0] as string, token: 'trl_made-up-token-bravo' },
  { id: `${prefix}13`, person: oldPeople[1] as string, token: 'trl_made-up-token-charlie' },
];
/** SHA-256 of a token as the current app stores it. */
export const hashOf = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

/** Made-up rows: `positions` per device, one every seven minutes from a fixed start, with the other kinds in step. */
export const oldData = (positions: number) => `
INSERT INTO users VALUES
 ('${oldPeople[0]}', 'ada@example.test', 'Ada Example', true, 'Europe/Brussels',
  '{"mapStyle":"dark","level":"mapped","showOwnActivity":true}', '2024-11-02T10:00:00Z'),
 ('${oldPeople[1]}', 'bo@example.test', 'Bo Example', false, 'Asia/Tokyo', '{}', '2025-01-15T09:30:00Z');
INSERT INTO devices (id, user_id, name, source, device_key, token_hash, token_hint, alerts_enabled,
  last_seen_at, last_recorded_at, last_lat, last_lon, last_accuracy, last_speed, last_altitude,
  last_course, last_motion, battery_level, battery_state, battery_recorded_at, live_trip,
  points_total, pending_settings, settings_applied_at) VALUES
 ('${oldDevices[0]?.id}', '${oldPeople[0]}', 'Ada phone', 'overland', 'ada-phone',
  '${hashOf(oldDevices[0]?.token ?? '')}', 'lpha', true, '2025-03-02T01:00:00Z', '2025-03-01T08:15:02Z',
  10.5, 20.25, 5, 1.25, 31.5, 90.5, '{walking}', 0.81, 'unplugged', '2025-03-01T08:15:02Z', NULL,
  ${positions}, 'balanced', '2025-03-01T07:00:00Z'),
 ('${oldDevices[1]?.id}', '${oldPeople[0]}', 'Ada tablet', 'owntracks', 'ada-tablet',
  '${hashOf(oldDevices[1]?.token ?? '')}', 'avo', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
  NULL, NULL, NULL, NULL, NULL, NULL, ${positions}, NULL, NULL),
 ('${oldDevices[2]?.id}', '${oldPeople[1]}', 'Bo phone', 'overland', 'bo-phone',
  '${hashOf(oldDevices[2]?.token ?? '')}', 'rlie', true, '2025-03-01T08:30:00Z', NULL, NULL, NULL, NULL,
  NULL, NULL, NULL, NULL, NULL, NULL, NULL,
  '{"mode":"cycling","startedAt":"2025-03-01T08:00:00Z","distanceM":1200.5}', ${positions}, NULL, NULL);
INSERT INTO locations (device_id, recorded_at, lat, lon, altitude, speed, course,
  horizontal_accuracy, vertical_accuracy, motion, battery_level, battery_state, wifi, extra)
SELECT d.id, timestamptz '2025-03-01T00:00:03Z' + i * interval '7 minutes',
  50 + (i % 997) / 1000.0, 4 + (i % 991) / 1000.0, (i % 50) * 0.5, (i % 13) * 0.25, (i % 360),
  3 + i % 7, 2 + i % 5, CASE WHEN i % 3 = 0 THEN ARRAY['walking'] ELSE '{}'::text[] END,
  (i % 100) / 100.0, CASE WHEN i % 4 = 0 THEN 'charging' ELSE 'unplugged' END,
  CASE WHEN i % 5 = 0 THEN 'MadeUpNet' END,
  CASE WHEN i % 2 = 0 THEN json_build_object('i', i, 'nested', json_build_object('a', i * 0.5))::jsonb END
FROM devices d, generate_series(0, ${positions - 1}) AS i;
INSERT INTO visits (device_id, recorded_at, arrived_at, departed_at, lat, lon, horizontal_accuracy, extra)
SELECT d.id, timestamptz '2025-03-01T00:30:00Z' + i * interval '11 minutes',
  timestamptz '2025-03-01T00:10:00Z' + i * interval '11 minutes', NULL,
  50.5 + (i % 97) / 1000.0, 4.5, 12, NULL
FROM devices d, generate_series(0, ${Math.max(1, Math.floor(positions / 20))}) AS i;
INSERT INTO trips (device_id, started_at, ended_at, mode, distance_m, duration_s, steps,
  stopped_automatically, start_location, end_location, extra)
SELECT d.id, timestamptz '2025-03-01T00:00:00Z' + i * interval '97 minutes',
  timestamptz '2025-03-01T00:15:00Z' + i * interval '97 minutes', 'walking', 1520.5, 900, 2100,
  i % 2 = 0, '{"lat": 1, "lon": 2}', '{"lat": 3, "lon": 4}', '{"note": "made-up"}'
FROM devices d, generate_series(0, ${Math.max(1, Math.floor(positions / 14))}) AS i;
INSERT INTO device_events (device_id, recorded_at, action, lat, lon, extra)
SELECT d.id, timestamptz '2025-03-01T00:00:05Z' + i * interval '131 minutes',
  CASE WHEN i % 2 = 0 THEN 'app_resume' ELSE 'app_pause' END, NULL, NULL, NULL
FROM devices d, generate_series(0, ${Math.max(1, Math.floor(positions / 18))}) AS i;
INSERT INTO ingest_rejects (device_id, received_at, reason, record) VALUES
 ('${oldDevices[0]?.id}', '2025-03-01T09:00:00Z', 'invalid timestamp', '{"properties": {"timestamp": "not a time"}}'),
 ('${oldDevices[2]?.id}', '2025-03-01T08:30:00Z', 'missing geometry', NULL);
INSERT INTO ingest_log (device_id, received_at, source, records, locations, duplicates, visits,
  trips, events, rejected, duration_ms, user_agent)
SELECT (SELECT id FROM devices ORDER BY id OFFSET i % 3 LIMIT 1),
  timestamptz '2025-03-01T01:00:00Z' + i * interval '3 hours',
  CASE WHEN i % 3 = 1 THEN 'owntracks' ELSE 'overland' END, 10 + i, 8 + i, 2, 0, 0, 0, 0,
  12 + i, CASE WHEN i % 2 = 0 THEN 'Overland/1.0 (made-up)' END
FROM generate_series(0, 14) AS i;
INSERT INTO mode_overrides (device_id, kind, from_at, to_at, mode, source, created_at, revoked_at) VALUES
 ('${oldDevices[0]?.id}', 'segment', '2025-03-01T00:10:00Z', '2025-03-01T00:25:00Z', 'cycling', 'ui',
  '2025-03-02T10:00:00Z', NULL),
 ('${oldDevices[0]?.id}', 'toggle', '2025-03-01T01:00:00Z', NULL, 'walking', 'api',
  '2025-03-02T11:00:00Z', '2025-03-02T12:00:00Z'),
 ('${oldDevices[2]?.id}', 'segment', '2025-03-01T02:00:00Z', '2025-03-01T02:30:00Z', 'driving', 'ui',
  '2025-03-02T09:00:00Z', NULL);
`;

/** The current app's database in memory, filled with made-up rows, as the export reads it (one connection, which `end` closes). */
export async function oldDatabase(positions = 600) {
  const db = new PGlite();
  await db.exec(oldSchema);
  await db.exec(oldData(positions));
  const source: Source = {
    query: async (text) => ({ rows: (await db.query<Record<string, unknown>>(text)).rows }),
    end: () => db.close(),
  };
  return { db, source };
}
