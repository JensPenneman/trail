-- Production's side of the hourly comparison, as JSON lines on standard output (a pipe, never a file),
-- in one REPEATABLE READ READ ONLY snapshot under the read-only role. The line forms are the shadow's
-- (next/apps/trail/ops/report-forms.ts); the canonical record text is the note's section 2.
--   psql -f compare.sql -v since=<hour> -v prefix=<seq> -v logcut=<hour> -v lost=<ids> -v open=<ranges> -v owed=<days> [-v alldays=on]
-- since: the previous run's snapshot hour (late days); prefix: surface 1's stored prefix; logcut: the
-- earliest log row looked at for a lost upload; lost: the log ids of earlier lost uploads, comma
-- separated; open: the seq ranges still open, "from-to" comma separated; owed: the device-days still
-- owed a judgement, "tag:day" comma separated; alldays=on plans every day
-- (the every-day comparison). Each variable may be left out or empty.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
\set QUIET on
\set FETCH_COUNT 1000
\set fmt 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
\pset format unaligned
\pset tuples_only on
\pset pager off
\if :{?since}
\else
\set since ''
\endif
\if :{?prefix}
\else
\set prefix 0
\endif
\if :{?logcut}
\else
\set logcut ''
\endif
\if :{?lost}
\else
\set lost ''
\endif
\if :{?open}
\else
\set open ''
\endif
\if :{?owed}
\else
\set owed ''
\endif
\if :{?alldays}
\else
\set alldays ''
\endif
SELECT :'alldays' = 'on' AS every \gset

SET TIME ZONE 'UTC';
-- The hourly session ends at 2 minutes; the every-day comparison keeps the role's 30 minutes of
-- transaction and lifts the statement limit to the same.
\if :every
SET statement_timeout = '30min';
SET transaction_timeout = '30min';
\else
SET transaction_timeout = '2min';
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- The first statement: the transaction's start, cut to the whole millisecond (not later than the
-- snapshot), the new prefix (never back: the lowest pending seq above the stored prefix less one,
-- else the highest seq) and the plan's cut for late days.
SELECT to_char(date_trunc('milliseconds', now()), :'fmt') AS snap,
  to_char(coalesce(nullif(:'since', '')::timestamptz, date_trunc('hour', now())) - interval '1 hour', :'fmt') AS late_from,
  to_char(coalesce(nullif(:'logcut', '')::timestamptz, (SELECT changed_at FROM mirror_state)), :'fmt') AS log_from,
  greatest(:prefix::bigint, coalesce(
    (SELECT min(seq) - 1 FROM mirror_outbox WHERE seq > :prefix::bigint AND delivered_at IS NULL AND set_aside_at IS NULL),
    (SELECT max(seq) FROM mirror_outbox), 0)) AS newprefix,
  (extract(epoch FROM date_trunc('hour', now()))::bigint / 3600) % 168 AS slot \gset

-- Seq numbers judged this run: the span above the stored prefix and the ranges still open.
SELECT coalesce(json_agg(r), '[]') AS regions FROM (
  SELECT row_number() OVER () AS n, lo, hi FROM (
    SELECT :prefix::bigint + 1 AS lo, :newprefix::bigint AS hi
    UNION ALL
    SELECT split_part(range, '-', 1)::bigint, split_part(range, '-', 2)::bigint
      FROM regexp_split_to_table(:'open', ',') AS range WHERE range <> ''
  ) AS ranges WHERE lo <= hi) AS r \gset

-- Each seq of a region that the snapshot lacks, as runs; a run never crosses a region.
SELECT coalesce(json_agg(json_build_object('line', 'p.gap', 'from', run_from, 'to', run_to)
  ORDER BY run_from), '[]') AS gaps FROM (
  SELECT min(s) AS run_from, max(s) AS run_to FROM (
    SELECT g.n, s, s - dense_rank() OVER (ORDER BY s) AS island
    FROM json_to_recordset(:'regions') AS g(n bigint, lo bigint, hi bigint)
    CROSS JOIN LATERAL generate_series(g.lo, g.hi) AS s
    WHERE NOT EXISTS (SELECT 1 FROM mirror_outbox WHERE seq = s)) AS missing
  GROUP BY n, island) AS runs \gset

-- A lost upload (section 4.1): a log row of an Overland device with no outbox row of its id, at or
-- after the log cut or named in the lost list. Its window runs to the device's next log row.
SELECT coalesce(json_agg(json_build_object(
    'id', l.id, 'device_id', l.device_id, 'received_at', to_char(l.received_at, :'fmt'),
    'to', to_char(coalesce(next.received_at, :'snap'::timestamptz), :'fmt'),
    'tag', left(encode(sha256(convert_to('trail-compare-device|' || l.device_id::text, 'UTF8')), 'hex'), 8),
    'counts', json_build_object('records', l.records, 'locations', l.locations,
      'duplicates', l.duplicates, 'visits', l.visits, 'trips', l.trips, 'events', l.events,
      'rejected', l.rejected)) ORDER BY l.id), '[]') AS lostrows
FROM ingest_log l
JOIN devices d ON d.id = l.device_id AND d.source = 'overland'
LEFT JOIN LATERAL (SELECT min(n.received_at) AS received_at FROM ingest_log n
  WHERE n.device_id = l.device_id AND (n.received_at, n.id) > (l.received_at, l.id)) AS next ON true
WHERE NOT EXISTS (SELECT 1 FROM mirror_outbox o WHERE o.production_log_id = l.id)
  AND (l.received_at >= :'log_from'::timestamptz
    OR l.id = ANY (string_to_array(nullif(:'lost', ''), ',')::bigint[])) \gset

-- The plan: the window (the snapshot's UTC day and the day before), the slot (each day of a device's
-- span whose day number is the slot, modulo 24 x 7), late days (positions received since the
-- previous snapshot hour, at most 7; and the device-days a run left lagging, planned again until judged,
-- whatever the time), loss days (rows of a lost upload's window, at most 7).
-- Every day of the span instead, uncapped, when alldays is on.
SELECT coalesce(json_agg(json_build_object('deviceId', device_id, 'day', day, 'reasons', reasons)
  ORDER BY device_id, day), '[]') AS plan FROM (
  SELECT device_id, day, json_agg(reason ORDER BY array_position(
    ARRAY['window', 'slot', 'late', 'loss'], reason)) AS reasons
  FROM (
    SELECT d.id AS device_id, :'snap'::timestamptz::date - w.back AS day, 'window' AS reason
      FROM devices d CROSS JOIN (VALUES (0), (1)) AS w(back)
    UNION ALL
    SELECT s.device_id, g::date, 'slot' FROM (
      SELECT d.id AS device_id,
        least((SELECT min(recorded_at) FROM locations WHERE device_id = d.id),
          (SELECT min(recorded_at) FROM visits WHERE device_id = d.id),
          (SELECT min(started_at) FROM trips WHERE device_id = d.id),
          (SELECT min(recorded_at) FROM device_events WHERE device_id = d.id))::date AS lo,
        greatest((SELECT max(recorded_at) FROM locations WHERE device_id = d.id),
          (SELECT max(recorded_at) FROM visits WHERE device_id = d.id),
          (SELECT max(started_at) FROM trips WHERE device_id = d.id),
          (SELECT max(recorded_at) FROM device_events WHERE device_id = d.id))::date AS hi
      FROM devices d) AS s
      CROSS JOIN LATERAL generate_series(s.lo::timestamp, s.hi::timestamp, '1 day') AS g
      WHERE :'every'::boolean OR (g::date - DATE '1970-01-01') % 168 = :slot
    UNION ALL
    (SELECT device_id, day, 'late' FROM (
      SELECT device_id, day, row_number() OVER (PARTITION BY device_id ORDER BY day DESC) AS rank FROM (
        SELECT DISTINCT device_id, recorded_at::date AS day FROM locations
        WHERE received_at > :'late_from'::timestamptz) AS late) AS ranked WHERE rank <= 7
    UNION
    SELECT d.id, split_part(o.entry, ':', 2)::date, 'late'
      FROM regexp_split_to_table(:'owed', ',') AS o(entry)
      JOIN devices d ON left(encode(sha256(convert_to('trail-compare-device|' || d.id::text, 'UTF8')), 'hex'), 8)
        = split_part(o.entry, ':', 1)
      WHERE o.entry <> '')
    UNION ALL
    SELECT device_id, day, 'loss' FROM (
      SELECT device_id, day, row_number() OVER (PARTITION BY device_id ORDER BY day DESC) AS rank FROM (
        SELECT DISTINCT w.device_id, l.recorded_at::date AS day
        FROM json_to_recordset(:'lostrows') AS w(device_id uuid, received_at timestamptz, "to" timestamptz)
        JOIN locations l ON l.device_id = w.device_id AND l.received_at >= w.received_at AND l.received_at < w."to") AS hit) AS ranked
      WHERE rank <= 7
  ) AS planned GROUP BY device_id, day) AS days \gset

-- p.head
SELECT json_build_object('line', 'p.head', 'snapshotAt', :'snap', 'slot', :slot, 'prefix', :newprefix,
  'enabled', enabled, 'changedAt', to_char(changed_at, :'fmt'), 'heartbeatAt', to_char(heartbeat_at, :'fmt'),
  'failedWrites', failed_writes,
  'log', (SELECT coalesce(json_agg(json_build_object('at', to_char(at, :'fmt'), 'event', event, 'count', count) ORDER BY at), '[]') FROM mirror_log),
  'pendingRows', (SELECT count(*) FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL),
  'pendingBytes', (SELECT coalesce(sum(payload_bytes), 0) FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL),
  'oldestPendingAgeS', (SELECT floor(extract(epoch FROM :'snap'::timestamptz - min(created_at)))::bigint FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL))
FROM mirror_state;

-- p.device: the id (for the shadow's questions) and the tag
SELECT json_build_object('line', 'p.device', 'deviceId', d.id,
  'tag', left(encode(sha256(convert_to('trail-compare-device|' || d.id::text, 'UTF8')), 'hex'), 8),
  'app', d.source, 'createdAt', to_char(d.created_at, :'fmt'), 'updatedAt', to_char(d.updated_at, :'fmt'),
  'presetNull', d.pending_settings IS NULL,
  'undelivered', (SELECT count(*) FROM mirror_outbox o WHERE o.device_id = d.id AND o.delivered_at IS NULL AND o.set_aside_at IS NULL),
  'setAside', (SELECT count(*) FROM mirror_outbox o WHERE o.device_id = d.id AND o.set_aside_at IS NOT NULL),
  'uploadsToday', (SELECT count(*) FROM ingest_log l WHERE l.device_id = d.id AND l.received_at >= date_trunc('day', :'snap'::timestamptz)),
  'uploadsYesterday', (SELECT count(*) FROM ingest_log l WHERE l.device_id = d.id
    AND l.received_at >= date_trunc('day', :'snap'::timestamptz) - interval '1 day' AND l.received_at < date_trunc('day', :'snap'::timestamptz)))
FROM devices d ORDER BY d.id;

-- p.pending: undelivered rows of a device that production no longer has
SELECT json_build_object('line', 'p.pending',
  'tag', left(encode(sha256(convert_to('trail-compare-device|' || device_id::text, 'UTF8')), 'hex'), 8), 'rows', count(*))
FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL AND device_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.id = device_id)
GROUP BY device_id ORDER BY device_id;

-- p.erasure: a person's erasure production has not yet delivered, by the person's tag
SELECT json_build_object('line', 'p.erasure',
  'personTag', left(encode(sha256(convert_to('trail-compare-person|' || person_id::text, 'UTF8')), 'hex'), 8), 'rows', count(*))
FROM mirror_outbox WHERE kind = 'erase_person' AND delivered_at IS NULL AND set_aside_at IS NULL
GROUP BY person_id ORDER BY person_id;

-- p.day: the four cells of a planned device-day (count and digest of the canonical record texts in
-- key order), and the positions without those of a lost upload's window where it has such rows
SELECT json_build_object('line', 'p.day', 'deviceId', c."deviceId",
  'tag', left(encode(sha256(convert_to('trail-compare-device|' || c."deviceId"::text, 'UTF8')), 'hex'), 8),
  'day', to_char(c.day, 'YYYY-MM-DD'), 'reasons', c.reasons,
  'positions', json_build_object('n', pos.n, 'sha', pos.sha),
  'visits', json_build_object('n', vis.n, 'sha', vis.sha),
  'trips', json_build_object('n', trp.n, 'sha', trp.sha),
  'events', ev.cell,
  'positionsKept', CASE WHEN pos.has_lost THEN json_build_object('n', pos.kept_n, 'sha', pos.kept_sha) END)
FROM json_to_recordset(:'plan') AS c("deviceId" uuid, day date, reasons json)
CROSS JOIN LATERAL (
  SELECT count(*) AS n, coalesce(encode(sha256(convert_to(string_agg(t, E'\n' ORDER BY k), 'UTF8')), 'hex'), '') AS sha,
    coalesce(bool_or(NOT kept), false) AS has_lost,
    count(*) FILTER (WHERE kept) AS kept_n,
    coalesce(encode(sha256(convert_to(string_agg(t, E'\n' ORDER BY k) FILTER (WHERE kept), 'UTF8')), 'hex'), '') AS kept_sha
  FROM (SELECT l.recorded_at AS k, NOT EXISTS (
        SELECT 1 FROM json_to_recordset(:'lostrows') AS w(device_id uuid, received_at timestamptz, "to" timestamptz)
        WHERE w.device_id = l.device_id AND l.received_at >= w.received_at AND l.received_at < w."to") AS kept,
      json_build_array(floor(extract(epoch FROM l.recorded_at) * 1000)::bigint::text,
        encode(float8send(l.lat + 0::float8), 'hex'), encode(float8send(l.lon + 0::float8), 'hex'),
        encode(float8send(l.altitude::float8 + 0::float8), 'hex'), encode(float8send(l.speed::float8 + 0::float8), 'hex'),
        encode(float8send(l.course::float8 + 0::float8), 'hex'),
        encode(float8send(l.horizontal_accuracy::float8 + 0::float8), 'hex'),
        encode(float8send(l.vertical_accuracy::float8 + 0::float8), 'hex'),
        encode(float8send(l.speed_accuracy::float8 + 0::float8), 'hex'),
        encode(float8send(l.course_accuracy::float8 + 0::float8), 'hex'),
        to_jsonb(l.motion)::text, encode(float8send(l.battery_level::float8 + 0::float8), 'hex'),
        l.battery_state, l.wifi, nullif(l.extra, 'null'::jsonb)::text)::text AS t
      FROM locations l WHERE l.device_id = c."deviceId" AND l.recorded_at >= c.day AND l.recorded_at < c.day + 1) AS rows) AS pos
CROSS JOIN LATERAL (
  SELECT count(*) AS n, coalesce(encode(sha256(convert_to(string_agg(t, E'\n' ORDER BY k), 'UTF8')), 'hex'), '') AS sha
  FROM (SELECT v.recorded_at AS k, json_build_array(floor(extract(epoch FROM v.recorded_at) * 1000)::bigint::text,
      floor(extract(epoch FROM v.arrived_at) * 1000)::bigint::text, floor(extract(epoch FROM v.departed_at) * 1000)::bigint::text,
      encode(float8send(v.lat + 0::float8), 'hex'), encode(float8send(v.lon + 0::float8), 'hex'),
      encode(float8send(v.horizontal_accuracy::float8 + 0::float8), 'hex'), nullif(v.extra, 'null'::jsonb)::text)::text AS t
    FROM visits v WHERE v.device_id = c."deviceId" AND v.recorded_at >= c.day AND v.recorded_at < c.day + 1) AS rows) AS vis
CROSS JOIN LATERAL (
  SELECT count(*) AS n, coalesce(encode(sha256(convert_to(string_agg(t, E'\n' ORDER BY k), 'UTF8')), 'hex'), '') AS sha
  FROM (SELECT r.started_at AS k, json_build_array(floor(extract(epoch FROM r.started_at) * 1000)::bigint::text,
      floor(extract(epoch FROM r.ended_at) * 1000)::bigint::text, r.mode,
      encode(float8send(r.distance_m + 0::float8), 'hex'), encode(float8send(r.duration_s + 0::float8), 'hex'),
      r.steps::text, r.stopped_automatically::text, nullif(r.start_location, 'null'::jsonb)::text,
      nullif(r.end_location, 'null'::jsonb)::text, nullif(r.extra, 'null'::jsonb)::text)::text AS t
    FROM trips r WHERE r.device_id = c."deviceId" AND r.started_at >= c.day AND r.started_at < c.day + 1) AS rows) AS trp
CROSS JOIN LATERAL (
  SELECT json_build_object('n', count(*), 'sha', coalesce(encode(sha256(convert_to(
      string_agg(t, E'\n' ORDER BY k, a COLLATE "C"), 'UTF8')), 'hex'), '')) AS cell
  FROM (SELECT e.recorded_at AS k, e.action AS a, json_build_array(floor(extract(epoch FROM e.recorded_at) * 1000)::bigint::text,
      e.action, encode(float8send(e.lat + 0::float8), 'hex'), encode(float8send(e.lon + 0::float8), 'hex'),
      nullif(e.extra, 'null'::jsonb)::text)::text AS t
    FROM device_events e WHERE e.device_id = c."deviceId" AND e.recorded_at >= c.day AND e.recorded_at < c.day + 1) AS rows) AS ev
ORDER BY c."deviceId", c.day;

-- p.ingest: every delivered or set-aside row of a region, with the log row's counts
SELECT json_build_object('line', 'p.ingest', 'seq', o.seq,
  'tag', left(encode(sha256(convert_to(CASE WHEN o.device_id IS NULL THEN 'trail-compare-person|' || o.person_id::text
    ELSE 'trail-compare-device|' || o.device_id::text END, 'UTF8')), 'hex'), 8),
  'logId', o.production_log_id, 'createdAt', to_char(o.created_at, :'fmt'),
  'deliveredAt', to_char(o.delivered_at, :'fmt'),
  'setAsideAt', to_char(o.set_aside_at, :'fmt'),
  'outcome', o.peer_outcome, 'answerSha', o.answer_sha256, 'peerAnswerSha', o.peer_answer_sha256,
  'refusals', o.refusals,
  'counts', (SELECT json_build_object('records', l.records, 'locations', l.locations, 'duplicates', l.duplicates,
      'visits', l.visits, 'trips', l.trips, 'events', l.events, 'rejected', l.rejected) FROM ingest_log l WHERE l.id = o.production_log_id))
FROM mirror_outbox o
WHERE EXISTS (SELECT 1 FROM json_to_recordset(:'regions') AS g(n bigint, lo bigint, hi bigint) WHERE o.seq BETWEEN g.lo AND g.hi)
  AND (o.delivered_at IS NOT NULL OR o.set_aside_at IS NOT NULL)
ORDER BY o.seq;

-- p.gap and p.lost
SELECT value FROM json_array_elements_text(:'gaps') AS gap(value);
SELECT json_build_object('line', 'p.lost', 'logId', id, 'tag', tag, 'receivedAt', received_at, 'counts', counts)
  FROM json_to_recordset(:'lostrows') AS l(id bigint, tag text, received_at text, counts json) ORDER BY id;

-- p.end: the number of lines of each kind
SELECT json_build_object('line', 'p.end', 'counts', json_build_object(
  'device', (SELECT count(*) FROM devices),
  'pending', (SELECT count(DISTINCT device_id) FROM mirror_outbox WHERE delivered_at IS NULL AND set_aside_at IS NULL
    AND device_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.id = device_id)),
  'erasure', (SELECT count(DISTINCT person_id) FROM mirror_outbox WHERE kind = 'erase_person' AND delivered_at IS NULL AND set_aside_at IS NULL),
  'day', json_array_length(:'plan'),
  'ingest', (SELECT count(*) FROM mirror_outbox o WHERE EXISTS (SELECT 1 FROM json_to_recordset(:'regions') AS g(n bigint, lo bigint, hi bigint)
    WHERE o.seq BETWEEN g.lo AND g.hi) AND (o.delivered_at IS NOT NULL OR o.set_aside_at IS NOT NULL)),
  'gap', json_array_length(:'gaps'), 'lost', json_array_length(:'lostrows')));
COMMIT;
