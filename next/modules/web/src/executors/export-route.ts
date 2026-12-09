import { ApiError } from '../api-error.ts';
import type { ExportFormatter } from '../export/export-formatter.ts';
import { exportQuery } from '../export/export-query.ts';
import type { ExportDevice, ExportRow, ExportTrip, ExportVisit } from '../export/export-types.ts';
import { formatterFor } from '../export/formatter-for.ts';
import { plainIds } from '../plain-ids.ts';
import type { Route } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { signedOut } from '../routes/signed-out.ts';

/** The module-auth resolver of a browser's session: the download is for a signed-in browser alone. */
const sessionResolver = 'auth.session';
const dayMs = 86_400_000;
/** The longest range one visits or trips read takes (the tracks reads' own limit): the range is read in windows of it. */
const windowMs = 400 * dayMs;

type Call = Parameters<Route>[0];
interface Owned {
  /** The device's typed id, as the tracks reads take it. */
  readonly typed: string;
  readonly device: ExportDevice;
}

const instantOf = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms);
const localDayOf = (ms: number, timeZone: string): string =>
  instantOf(ms).toZonedDateTimeISO(timeZone).toPlainDate().toString();

/** The chunks of one download, in the order of the formatter's contract: visits and trips of every device, then the points. */
async function* exportChunks(
  call: Call,
  owned: readonly Owned[],
  range: { readonly fromMs: number; readonly toMs: number; readonly formatter: ExportFormatter },
): AsyncGenerator<string> {
  const { formatter } = range;
  yield formatter.begin();
  const spans = new Map<string, { from: number; to: number }>();
  for (const one of owned) {
    const span = await clampedSpan(call, one.typed, range);
    if (span === undefined) continue;
    spans.set(one.typed, span);
    const { visits, trips } = await visitsAndTrips(call, one.typed, span);
    const text = formatter.visits(one.device, visits) + formatter.trips(one.device, trips);
    if (text !== '') yield text;
  }
  for (const one of owned) {
    const span = spans.get(one.typed);
    if (span === undefined) continue;
    let after = span.from;
    for (;;) {
      const page = (await call.invoke('tracks.exportPoints', {
        deviceId: one.typed,
        from: instantOf(span.from),
        to: instantOf(span.to),
        after: instantOf(after),
      })) as { items: string; nextAfter?: string };
      const rows = JSON.parse(page.items) as ExportRow[];
      if (rows.length > 0) yield formatter.rows(one.device, rows);
      if (page.nextAfter === undefined) break;
      after = Date.parse(page.nextAfter);
    }
    yield formatter.endDevice(one.device);
  }
  yield formatter.end();
}

/** The part of the range a device has points in (its recorded span, clamped to the range), or undefined when it has none. */
async function clampedSpan(
  call: Call,
  deviceId: string,
  range: { readonly fromMs: number; readonly toMs: number },
): Promise<{ from: number; to: number } | undefined> {
  const answer = (await call.invoke('tracks.exportPoints', {
    deviceId,
    from: instantOf(range.fromMs),
    to: instantOf(range.toMs),
  })) as { spanFrom?: string; spanTo?: string };
  if (answer.spanFrom === undefined || answer.spanTo === undefined) return undefined;
  const from = Math.max(range.fromMs, Date.parse(answer.spanFrom));
  const to = Math.min(range.toMs, Date.parse(answer.spanTo));
  return to > from ? { from, to } : undefined;
}

/** The visits and trips of a device in a span, read in windows; one that reaches over a window's edge is kept once. */
async function visitsAndTrips(
  call: Call,
  deviceId: string,
  span: { readonly from: number; readonly to: number },
): Promise<{ visits: ExportVisit[]; trips: ExportTrip[] }> {
  const visits: ExportVisit[] = [];
  const trips: ExportTrip[] = [];
  const seen = new Set<string>();
  for (let at = span.from; at < span.to; at += windowMs) {
    const until = Math.min(span.to, at + windowMs);
    const window = { deviceId, from: instantOf(at), to: instantOf(until) };
    const found = (await call.invoke('tracks.rawVisits', window)) as { visits: string };
    for (const visit of JSON.parse(found.visits) as Record<string, unknown>[]) {
      const key = `v|${String(visit.recordedAt)}|${String(visit.arrivedAt)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      visits.push({
        recordedAt: String(visit.recordedAt),
        arrivedAt: typeof visit.arrivedAt === 'string' ? visit.arrivedAt : null,
        departedAt: typeof visit.departedAt === 'string' ? visit.departedAt : null,
        lat: Number(visit.lat),
        lon: Number(visit.lon),
        accuracy: typeof visit.accuracy === 'number' ? visit.accuracy : null,
      });
    }
    const ended = (await call.invoke('tracks.rawTrips', window)) as { trips: string };
    for (const trip of JSON.parse(ended.trips) as Record<string, unknown>[]) {
      const key = `t|${String(trip.startedAt)}|${String(trip.endedAt)}|${String(trip.mode)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      trips.push({
        startedAt: String(trip.startedAt),
        endedAt: String(trip.endedAt),
        mode: String(trip.mode),
        distanceM: Number(trip.distanceM),
        durationS: Number(trip.durationS),
        steps: typeof trip.steps === 'number' ? trip.steps : null,
        stoppedAutomatically: trip.stoppedAutomatically === true,
      });
    }
  }
  return { visits, trips };
}

/**
 * `GET /api/export`: the signed-in person's visits, trips and points of a range as one download.
 * Each device's visits and trips come first, then its points, page by page: one page is one UTC
 * day of hour rows. The range is clamped to the recorded span of each device, so a device with no
 * points in the range reads nothing more than its span check. The stream reads a page only when the
 * client asks for the next chunk, so a client that goes away stops the reads there.
 */
export const exportRoute: Route = async (call: Call) => {
  const { principal } = call.ctx.session;
  if (principal.kind !== 'user' || principal.via !== sessionResolver) throw signedOut;
  const query = parseBody(exportQuery, Object.fromEntries(new URL(call.request.url).searchParams));

  const listed = (await call.invoke('devices.listDevices', {})) as {
    timeZone?: string;
    devices: readonly { id: string; name: string; deviceKey: string }[];
  };
  const timeZone = listed.timeZone ?? 'UTC';
  let owned: Owned[] = listed.devices.map((record) => ({
    typed: record.id,
    device: {
      id: plainIds.render('dev', record.id) ?? record.id,
      name: record.name,
      deviceKey: record.deviceKey,
    },
  }));
  if (query.deviceIds !== undefined) {
    const wanted = new Set(query.deviceIds.map((id) => id.toLowerCase()));
    owned = owned.filter((one) => wanted.has(one.device.id));
    if (owned.length !== wanted.size) throw new ApiError(404, 'not_found', 'No such device.');
  }

  const [fromMs, toMs] = [Date.parse(query.from), Date.parse(query.to)];
  const formatter = formatterFor(query.format, new Date());
  const filename = `trail-${localDayOf(fromMs, timeZone)}_${localDayOf(toMs - 1, timeZone)}.${formatter.extension}`;
  const body = exportChunks(call, owned, { fromMs, toMs, formatter });
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          const next = await body.next();
          if (next.done) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(next.value));
        },
        async cancel() {
          // The client went away: the generator ends here, and no further page is read.
          await body.return(undefined);
        },
        // No queue: pull runs only when the client asks, so no page is read ahead of a read.
      },
      { highWaterMark: 0 },
    ),
    {
      status: 200,
      headers: {
        'content-type': formatter.contentType,
        'content-disposition': `attachment; filename="${filename}"`,
        'cache-control': 'no-store',
      },
    },
  );
};
