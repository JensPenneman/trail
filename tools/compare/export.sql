-- The comparer's exports of production, as JSON lines on standard output, in one snapshot.
-- Run by psql under the read-only role: psql -v mode=<whole|directory|counts> -f export.sql
-- Mode whole: every line of the seed's export; directory: people and devices only, for the sync;
-- counts: the `end` line of the whole export alone, for the seed's free-space check.
-- A line is one JSON object (`line` names its kind); the form is the comparer's note, 6.1. The
-- reader refuses a stream without its `end` line, which a failed statement never reaches.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
\set QUIET on
\set FETCH_COUNT 1000
\set fmt 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
\pset format unaligned
\pset tuples_only on
\pset pager off
SELECT :'mode' = 'whole' AS whole, :'mode' = 'directory' AS directory, :'mode' = 'counts' AS counts \gset
\if :whole
\elif :directory
\elif :counts
\else
DO $$ BEGIN RAISE EXCEPTION 'unknown mode'; END $$;
\endif

SET TIME ZONE 'UTC';
-- The hourly directory export ends at 2 minutes; the whole export keeps the role's 30 minutes.
\if :directory
SET transaction_timeout = '2min';
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- The first statement takes the snapshot; clock_timestamp() runs after it.
\if :whole
SELECT json_build_object('line', 'state', 'snapshotAt', to_char(clock_timestamp(), :'fmt'),
  'enabled', enabled, 'changedAt', to_char(changed_at, :'fmt'),
  'heartbeatAt', to_char(heartbeat_at, :'fmt'), 'failedWrites', failed_writes) FROM mirror_state;
\elif :directory
SELECT json_build_object('line', 'state', 'snapshotAt', to_char(clock_timestamp(), :'fmt'));
\endif

\if :counts
\else
SELECT json_build_object('line', 'person', 'personId', id, 'timeZone', timezone)
  FROM users ORDER BY id;
SELECT json_build_object('line', 'device', 'deviceId', id, 'personId', user_id, 'app', source,
  'pendingPreset', pending_settings) FROM devices ORDER BY id;
\endif

-- The four kinds of one device and time together; ties of one kind end at the primary key.
\if :whole
SELECT line FROM (
  SELECT device_id, recorded_at AS at, 1 AS kind, '' AS action, json_build_object(
    'line', 'position', 'deviceId', device_id, 'recordedAt', to_char(recorded_at, :'fmt'),
    'lat', lat, 'lon', lon, 'altitude', altitude::float8, 'speed', speed::float8,
    'course', course::float8, 'horizontalAccuracy', horizontal_accuracy::float8,
    'verticalAccuracy', vertical_accuracy::float8, 'speedAccuracy', speed_accuracy::float8,
    'courseAccuracy', course_accuracy::float8, 'motion', motion,
    'batteryLevel', battery_level::float8, 'batteryState', battery_state, 'wifi', wifi,
    'extra', extra) AS line FROM locations
  UNION ALL
  SELECT device_id, recorded_at, 2, '', json_build_object(
    'line', 'visit', 'deviceId', device_id, 'recordedAt', to_char(recorded_at, :'fmt'),
    'arrivedAt', to_char(arrived_at, :'fmt'), 'departedAt', to_char(departed_at, :'fmt'),
    'lat', lat, 'lon', lon, 'horizontalAccuracy', horizontal_accuracy::float8,
    'extra', extra) FROM visits
  UNION ALL
  SELECT device_id, started_at, 3, '', json_build_object(
    'line', 'trip', 'deviceId', device_id, 'startedAt', to_char(started_at, :'fmt'),
    'endedAt', to_char(ended_at, :'fmt'), 'mode', mode, 'distanceM', distance_m,
    'durationS', duration_s, 'steps', steps, 'stoppedAutomatically', stopped_automatically,
    'startLocation', start_location, 'endLocation', end_location, 'extra', extra) FROM trips
  UNION ALL
  SELECT device_id, recorded_at, 4, action, json_build_object(
    'line', 'event', 'deviceId', device_id, 'recordedAt', to_char(recorded_at, :'fmt'),
    'action', action, 'lat', lat, 'lon', lon, 'extra', extra) FROM device_events
) AS records ORDER BY device_id, at, kind, action COLLATE "C";

SELECT json_build_object('line', 'reject', 'deviceId', device_id,
  'receivedAt', to_char(received_at, :'fmt'), 'reason', reason, 'record', record)
  FROM ingest_rejects ORDER BY device_id, received_at, reason COLLATE "C", record::text COLLATE "C";

SELECT json_build_object('line', 'log', 'sourceLogId', id, 'deviceId', device_id,
  'receivedAt', to_char(received_at, :'fmt'), 'counts', json_build_object('records', records,
  'locations', locations, 'duplicates', duplicates, 'visits', visits, 'trips', trips,
  'events', events, 'rejected', rejected)) FROM ingest_log ORDER BY id;

SELECT json_build_object('line', 'outbox', 'outboxId', id, 'kind', kind)
  FROM mirror_outbox ORDER BY seq;
\endif

\if :directory
SELECT json_build_object('line', 'end', 'counts', json_build_object(
  'person', (SELECT count(*) FROM users), 'device', (SELECT count(*) FROM devices)));
\else
SELECT json_build_object('line', 'end', 'counts', json_build_object(
  'person', (SELECT count(*) FROM users), 'device', (SELECT count(*) FROM devices),
  'position', (SELECT count(*) FROM locations), 'visit', (SELECT count(*) FROM visits),
  'trip', (SELECT count(*) FROM trips), 'event', (SELECT count(*) FROM device_events),
  'reject', (SELECT count(*) FROM ingest_rejects), 'log', (SELECT count(*) FROM ingest_log),
  'outbox', (SELECT count(*) FROM mirror_outbox)));
\endif
COMMIT;
