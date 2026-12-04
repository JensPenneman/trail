/*
 * The statements of the export of the current app's database, in the order of the export's lines
 * (the form of ops/line-forms.ts). Every statement answers one column, `line`, the text of one JSON
 * object, and is read through a cursor, so the program holds one batch of lines at a time.
 */
const fmt = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

/** The newest position, the battery and the live trip of a device, as the new app's device cache holds them (a member the old row cannot fill is null). */
const cache = `json_build_object(
  'lastLocation', CASE WHEN last_lat IS NULL OR last_lon IS NULL OR last_recorded_at IS NULL THEN NULL
    ELSE json_build_object('lat', last_lat, 'lon', last_lon,
      'recordedAt', to_char(last_recorded_at, ${fmt}), 'accuracy', last_accuracy::float8,
      'speed', last_speed::float8, 'altitude', last_altitude::float8, 'course', last_course::float8,
      'motion', COALESCE(last_motion, '{}'::text[])) END,
  'battery', CASE WHEN battery_recorded_at IS NULL THEN NULL
    ELSE json_build_object('level', battery_level::float8, 'state', battery_state,
      'recordedAt', to_char(battery_recorded_at, ${fmt})) END,
  'liveTrip', live_trip)`;

/** The first statement of the snapshot: the time it was taken. */
export const stateLine = `SELECT json_build_object('line', 'state',
  'snapshotAt', to_char(clock_timestamp(), ${fmt}))::text AS line`;

/** How many other sessions the role of the export holds on this database: the current app's own, which must be gone. */
export const openSessions = `SELECT count(*)::int AS n FROM pg_stat_activity
  WHERE usename = current_user AND datname = current_database() AND pid <> pg_backend_pid()`;

/** The statements that answer the lines between `state` and `end`, in order. */
export const lineStatements: readonly string[] = [
  `SELECT json_build_object('line', 'person', 'personId', id, 'timeZone', timezone, 'email', email,
    'displayName', display_name, 'isAdmin', is_admin, 'preferences', preferences,
    'joinedAt', to_char(created_at, ${fmt}))::text AS line FROM users ORDER BY id`,
  `SELECT json_build_object('line', 'device', 'deviceId', id, 'personId', user_id, 'app', source,
    'pendingPreset', pending_settings, 'name', name, 'deviceKey', device_key,
    'tokenHash', token_hash, 'tokenHint', token_hint, 'alertsEnabled', alerts_enabled,
    'settingsAppliedAt', to_char(settings_applied_at, ${fmt}),
    'lastSeenAt', to_char(last_seen_at, ${fmt}), 'cache', ${cache},
    'pointsTotal', points_total)::text AS line FROM devices ORDER BY id`,
  // The four kinds of one device and time together; ties of one kind end at the primary key.
  `SELECT line::text AS line FROM (
    SELECT device_id, recorded_at AS at, 1 AS kind, '' AS action, json_build_object(
      'line', 'position', 'deviceId', device_id, 'recordedAt', to_char(recorded_at, ${fmt}),
      'lat', lat, 'lon', lon, 'altitude', altitude::float8, 'speed', speed::float8,
      'course', course::float8, 'horizontalAccuracy', horizontal_accuracy::float8,
      'verticalAccuracy', vertical_accuracy::float8, 'speedAccuracy', speed_accuracy::float8,
      'courseAccuracy', course_accuracy::float8, 'motion', motion,
      'batteryLevel', battery_level::float8, 'batteryState', battery_state, 'wifi', wifi,
      'extra', extra) AS line FROM locations
    UNION ALL
    SELECT device_id, recorded_at, 2, '', json_build_object(
      'line', 'visit', 'deviceId', device_id, 'recordedAt', to_char(recorded_at, ${fmt}),
      'arrivedAt', to_char(arrived_at, ${fmt}), 'departedAt', to_char(departed_at, ${fmt}),
      'lat', lat, 'lon', lon, 'horizontalAccuracy', horizontal_accuracy::float8,
      'extra', extra) FROM visits
    UNION ALL
    SELECT device_id, started_at, 3, '', json_build_object(
      'line', 'trip', 'deviceId', device_id, 'startedAt', to_char(started_at, ${fmt}),
      'endedAt', to_char(ended_at, ${fmt}), 'mode', mode, 'distanceM', distance_m,
      'durationS', duration_s, 'steps', steps, 'stoppedAutomatically', stopped_automatically,
      'startLocation', start_location, 'endLocation', end_location, 'extra', extra) FROM trips
    UNION ALL
    SELECT device_id, recorded_at, 4, action, json_build_object(
      'line', 'event', 'deviceId', device_id, 'recordedAt', to_char(recorded_at, ${fmt}),
      'action', action, 'lat', lat, 'lon', lon, 'extra', extra) FROM device_events
  ) AS records ORDER BY device_id, at, kind, action COLLATE "C"`,
  `SELECT json_build_object('line', 'reject', 'deviceId', device_id,
    'receivedAt', to_char(received_at, ${fmt}), 'reason', reason, 'record', record)::text AS line
    FROM ingest_rejects
    ORDER BY device_id, received_at, reason COLLATE "C", record::text COLLATE "C"`,
  `SELECT json_build_object('line', 'log', 'sourceLogId', id, 'deviceId', device_id,
    'receivedAt', to_char(received_at, ${fmt}), 'counts', json_build_object('records', records,
    'locations', locations, 'duplicates', duplicates, 'visits', visits, 'trips', trips,
    'events', events, 'rejected', rejected), 'source', source, 'durationMs', duration_ms,
    'userAgent', user_agent)::text AS line FROM ingest_log ORDER BY id`,
  `SELECT json_build_object('line', 'modeOverride', 'deviceId', device_id, 'kind', kind,
    'fromAt', to_char(from_at, ${fmt}), 'toAt', to_char(to_at, ${fmt}), 'mode', mode,
    'source', source, 'createdAt', to_char(created_at, ${fmt}),
    'revokedAt', to_char(revoked_at, ${fmt}))::text AS line FROM mode_overrides ORDER BY created_at, id`,
];

/** The last line: the counts of every kind, taken in the same snapshot. */
export const endLine = `SELECT json_build_object('line', 'end', 'counts', json_build_object(
  'person', (SELECT count(*) FROM users), 'device', (SELECT count(*) FROM devices),
  'position', (SELECT count(*) FROM locations), 'visit', (SELECT count(*) FROM visits),
  'trip', (SELECT count(*) FROM trips), 'event', (SELECT count(*) FROM device_events),
  'reject', (SELECT count(*) FROM ingest_rejects),
  'log', (SELECT count(*) FROM ingest_log),
  'modeOverride', (SELECT count(*) FROM mode_overrides)))::text AS line`;
