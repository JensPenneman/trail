select "last_recorded_at", "battery_recorded_at", "pending_settings", "stale_alerted_at" from "devices" where "devices"."id" = $1 for update

    WITH input AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(
        recorded_at timestamptz, lat double precision, lon double precision, altitude real,
        speed real, course real, horizontal_accuracy real, vertical_accuracy real,
        speed_accuracy real, course_accuracy real, motion text[], battery_level real,
        battery_state text, wifi text, extra jsonb
      )
    ),
    inserted AS (
      INSERT INTO locations (
        device_id, recorded_at, lat, lon, altitude, speed, course, horizontal_accuracy,
        vertical_accuracy, speed_accuracy, course_accuracy, motion, battery_level, battery_state,
        wifi, extra
      )
      SELECT $2::uuid, recorded_at, lat, lon, altitude, speed, course, horizontal_accuracy,
        vertical_accuracy, speed_accuracy, course_accuracy, coalesce(motion, '{}'::text[]),
        battery_level, battery_state, wifi, extra
      FROM input
      ON CONFLICT (device_id, recorded_at) DO NOTHING
      RETURNING recorded_at, lat, lon, speed, horizontal_accuracy, altitude
    ),
    cells AS (
    INSERT INTO heat_cells AS h (device_id, z, x, y, count, first_at, last_at)
    SELECT $3::uuid, t.z, t.x, t.y, count(*)::int, min(t.recorded_at), max(t.recorded_at)
    FROM (
      SELECT zl.z, p.recorded_at,
        least(greatest(floor((p.lon + 180.0) / 360.0 * (1 << zl.z))::int, 0), (1 << zl.z) - 1) AS x,
        least(
    greatest(
      floor((1.0 - ln(tan(radians(least(greatest(p.lat, -85.0511287798), 85.0511287798))) + 1.0 / cos(radians(least(greatest(p.lat, -85.0511287798), 85.0511287798)))) / pi()) / 2.0 * (1 << zl.z))::int,
      0
    ),
    (1 << zl.z) - 1
  ) AS y
      FROM inserted AS p
      CROSS JOIN (VALUES (6), (9), (12), (15), (18), (20)) AS zl(z)
      WHERE p.horizontal_accuracy IS NULL OR p.horizontal_accuracy <= $4
    ) AS t
    GROUP BY t.z, t.x, t.y
    ON CONFLICT (device_id, z, x, y) DO UPDATE SET
      count = h.count + excluded.count,
      first_at = least(h.first_at, excluded.first_at),
      last_at = greatest(h.last_at, excluded.last_at)
  )
    SELECT recorded_at, lat, lon, speed, horizontal_accuracy, altitude
    FROM inserted
    ORDER BY recorded_at
  

    INSERT INTO visits (device_id, recorded_at, arrived_at, departed_at, lat, lon, horizontal_accuracy, extra)
    SELECT $1::uuid, r.recorded_at, r.arrived_at, r.departed_at, r.lat, r.lon,
      r.horizontal_accuracy, r.extra
    FROM jsonb_to_recordset($2::jsonb) AS r(
      recorded_at timestamptz, arrived_at timestamptz, departed_at timestamptz,
      lat double precision, lon double precision, horizontal_accuracy real, extra jsonb
    )
    ON CONFLICT (device_id, recorded_at) DO NOTHING
    RETURNING recorded_at::text, arrived_at::text, departed_at::text
  

    INSERT INTO trips (
      device_id, started_at, ended_at, mode, distance_m, duration_s, steps, stopped_automatically,
      start_location, end_location, extra
    )
    SELECT $1::uuid, r.started_at, r.ended_at, r.mode, r.distance_m, r.duration_s, r.steps,
      r.stopped_automatically, r.start_location, r.end_location, r.extra
    FROM jsonb_to_recordset($2::jsonb) AS r(
      started_at timestamptz, ended_at timestamptz, mode text, distance_m double precision,
      duration_s double precision, steps integer, stopped_automatically boolean,
      start_location jsonb, end_location jsonb, extra jsonb
    )
    ON CONFLICT (device_id, started_at) DO NOTHING
    RETURNING started_at::text, ended_at::text
  

    INSERT INTO device_events (device_id, recorded_at, action, lat, lon, extra)
    SELECT $1::uuid, r.recorded_at, r.action, r.lat, r.lon, r.extra
    FROM jsonb_to_recordset($2::jsonb) AS r(
      recorded_at timestamptz, action text, lat double precision, lon double precision, extra jsonb
    )
    ON CONFLICT (device_id, recorded_at, action) DO NOTHING
  
update "devices" set "last_seen_at" = $1, "last_recorded_at" = $2, "last_lat" = $3, "last_lon" = $4, "last_accuracy" = $5, "last_speed" = $6, "last_altitude" = $7, "last_course" = $8, "last_motion" = $9, "battery_level" = $10, "battery_state" = $11, "battery_recorded_at" = $12, "live_trip" = $13, "points_total" = "devices"."points_total" + $14, "stale_alerted_at" = $15 where "devices"."id" = $16
insert into "ingest_log" ("id", "device_id", "received_at", "source", "records", "locations", "duplicates", "visits", "trips", "events", "rejected", "duration_ms", "user_agent") values (default, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
