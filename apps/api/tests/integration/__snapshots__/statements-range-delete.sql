SET LOCAL statement_timeout = '15min'
select "last_recorded_at" from "devices" where "devices"."id" = $1 for update
SELECT pg_advisory_xact_lock(hashtextextended($1, 0))
DELETE FROM locations WHERE device_id = $1 AND "recorded_at" >= $2::timestamptz AND "recorded_at" < $3::timestamptz

      DELETE FROM visits WHERE device_id = $1 AND "recorded_at" >= $2::timestamptz AND "recorded_at" < $3::timestamptz
      RETURNING recorded_at::text, arrived_at::text, departed_at::text
    

      DELETE FROM trips WHERE device_id = $1 AND "started_at" >= $2::timestamptz AND "started_at" < $3::timestamptz
      RETURNING started_at::text, ended_at::text
    
DELETE FROM device_events WHERE device_id = $1 AND "recorded_at" >= $2::timestamptz AND "recorded_at" < $3::timestamptz

        WITH removed AS (
          DELETE FROM segments
          WHERE device_id = $1
            AND started_at < $2::timestamptz AND ended_at > $3::timestamptz
          RETURNING started_at, ended_at
        )
        SELECT min(started_at)::text AS first, max(ended_at)::text AS last FROM removed
      

    INSERT INTO processing_queue (device_id, from_at, to_at, reason, from_level, priority, next_at)
    VALUES ($1, $2::timestamptz,
      $3::timestamptz, $4, $5, $6,
      $7::timestamptz)
    ON CONFLICT (device_id, from_at) DO UPDATE SET
      to_at = greatest(processing_queue.to_at, excluded.to_at),
      reason = excluded.reason,
      from_level = CASE
        WHEN array_position(ARRAY['averaged', 'mapped', 'inferred'], excluded.from_level) < array_position(ARRAY['averaged', 'mapped', 'inferred'], processing_queue.from_level)
        THEN excluded.from_level ELSE processing_queue.from_level END,
      priority = least(processing_queue.priority, excluded.priority),
      next_at = least(processing_queue.next_at, excluded.next_at),
      missing_tiles = NULL,
      enqueued_at = now()
  
SELECT 1 FROM devices WHERE id = $1 FOR UPDATE
DELETE FROM heat_cells WHERE device_id = $1 AND z = ANY($2::smallint[])

    INSERT INTO heat_cells AS h (device_id, z, x, y, count, first_at, last_at)
    SELECT $1::uuid, t.z, t.x, t.y, count(*)::int, min(t.recorded_at), max(t.recorded_at)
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
      FROM (SELECT recorded_at, lat, lon, horizontal_accuracy FROM locations WHERE device_id = $2) AS p
      CROSS JOIN (VALUES (6), (9), (12), (15), (18), (20)) AS zl(z)
      WHERE p.horizontal_accuracy IS NULL OR p.horizontal_accuracy <= $3
    ) AS t
    GROUP BY t.z, t.x, t.y
    ON CONFLICT (device_id, z, x, y) DO UPDATE SET
      count = h.count + excluded.count,
      first_at = least(h.first_at, excluded.first_at),
      last_at = greatest(h.last_at, excluded.last_at)
  
DELETE FROM heat_days WHERE device_id = $1::uuid AND day = ANY($2::date[])

    WITH pts AS (
      SELECT p.recorded_at, coalesce(p.lat_map, p.lat_avg) AS lat,
        coalesce(p.lon_map, p.lon_avg) AS lon, p.speed_avg,
        lead(p.recorded_at) OVER w AS next_at,
        lead(coalesce(p.lat_map, p.lat_avg)) OVER w AS next_lat,
        lead(coalesce(p.lon_map, p.lon_avg)) OVER w AS next_lon
      FROM processed_points p
      WHERE p.device_id = $1::uuid AND p.kept AND p.recorded_at >= $2::timestamptz
        AND p.recorded_at < $3::timestamptz
      WINDOW w AS (ORDER BY p.recorded_at)
    ), tagged AS (
      SELECT o.lat, o.lon, o.speed_avg, (o.recorded_at AT TIME ZONE $4)::date AS day,
        CASE WHEN s.ended_at >= o.recorded_at
          THEN (CASE s.kind WHEN 'move' THEN coalesce(s.mode, 'unknown') ELSE 'stationary' END)
          ELSE 'unknown' END AS mode,
        s.ended_at >= o.recorded_at AND s.kind = 'move' AND o.next_at IS NOT NULL
          AND extract(epoch FROM o.next_at - o.recorded_at) <= $5 AS moving,
        extract(epoch FROM o.next_at - o.recorded_at) AS dt,
        2 * 6371008.8 * asin(sqrt(least(1, power(sin(radians(o.next_lat - o.lat) / 2), 2)
          + cos(radians(o.lat)) * cos(radians(o.next_lat))
            * power(sin(radians(o.next_lon - o.lon) / 2), 2)))) AS metres
      FROM pts o
      LEFT JOIN LATERAL (
        SELECT kind, mode, ended_at FROM segments
        WHERE device_id = $6::uuid AND started_at <= o.recorded_at
        ORDER BY started_at DESC LIMIT 1
      ) s ON TRUE
    ), cells AS (
      SELECT z.z, least(greatest(floor((t.lon + 180.0) / 360.0 * (1 << z.z))::int, 0), (1 << z.z) - 1) AS x, least(
    greatest(
      floor((1.0 - ln(tan(radians(least(greatest(t.lat, -85.0511287798), 85.0511287798))) + 1.0 / cos(radians(least(greatest(t.lat, -85.0511287798), 85.0511287798)))) / pi()) / 2.0 * (1 << z.z))::int,
      0
    ),
    (1 << z.z) - 1
  ) AS y,
        t.day, t.mode, t.moving, t.dt, t.metres,
        coalesce(t.speed_avg, t.metres / nullif(t.dt, 0)) AS speed
      FROM tagged t
      CROSS JOIN (VALUES (12), (15), (18)) AS z(z)
      WHERE t.day = ANY($7::date[])
    )
    INSERT INTO heat_days (device_id, z, x, y, day, mode, points, move_s, distance_m, speed_s,
      max_speed, computed_at)
    SELECT $8::uuid, c.z, c.x, c.y, c.day, c.mode, count(*)::int,
      coalesce(round(sum(c.dt) FILTER (WHERE c.moving))::int, 0),
      coalesce(sum(c.metres) FILTER (WHERE c.moving), 0)::real,
      coalesce(sum(c.dt * c.speed) FILTER (WHERE c.moving), 0)::real,
      max(c.speed) FILTER (WHERE c.moving)::real, now()
    FROM cells c
    GROUP BY c.z, c.x, c.y, c.day, c.mode
  
select "device_id", "recorded_at", "received_at", "lat", "lon", "altitude", "speed", "course", "horizontal_accuracy", "vertical_accuracy", "speed_accuracy", "course_accuracy", "motion", "battery_level", "battery_state", "wifi", "extra" from "locations" where "locations"."device_id" = $1 order by "locations"."recorded_at" desc limit $2
update "devices" set "updated_at" = $1, "last_recorded_at" = $2, "last_lat" = $3, "last_lon" = $4, "last_accuracy" = $5, "last_speed" = $6, "last_altitude" = $7, "last_course" = $8, "last_motion" = $9, "points_total" = greatest("devices"."points_total" - $10, 0) where "devices"."id" = $11

        SELECT date::text AS date FROM daily_stats
        WHERE device_id = $1
          AND date BETWEEN $2::date
            AND $3::date
      
