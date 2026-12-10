import type { ExportFormatter } from './export-formatter.ts';
import type { ExportDevice, ExportRow, ExportTrip, ExportVisit } from './export-types.ts';

/*
 * Points, visits and trips as a GeoJSON FeatureCollection with Overland's own property names (a
 * visit has `action: "visit"`, a trip `type: "trip"`), so an export can be replayed into any
 * Overland receiver. `kind` says what each feature is. Unknown values are left out, not written null.
 */
type Column = readonly [name: string, value: unknown];

/** The properties of a feature: the names and values given, without the unknown ones. */
const propertiesOf = (...columns: readonly Column[]): Record<string, unknown> =>
  Object.fromEntries(columns.filter(([, value]) => value !== null));

/* What the phone sent besides the columns, under its own names, and the columns over it where they
 * have a value: an empty column never hides a value of the same name. */
const withExtra = (
  extra: Readonly<Record<string, unknown>> | null,
  columns: readonly Column[],
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries({ ...extra, ...propertiesOf(...columns) }).filter(([, value]) => value !== null),
  );

const point = (lon: number, lat: number) => ({ type: 'Point', coordinates: [lon, lat] });

function locationFeature(device: ExportDevice, row: ExportRow): object {
  return {
    type: 'Feature',
    geometry: point(row.lon, row.lat),
    properties: withExtra(row.extra, [
      ['kind', 'location'],
      ['timestamp', row.recordedAt],
      ['device_id', device.deviceKey],
      ['device_name', device.name],
      ['altitude', row.altitude],
      ['speed', row.speed],
      ['course', row.course],
      ['horizontal_accuracy', row.horizontalAccuracy],
      ['vertical_accuracy', row.verticalAccuracy],
      ['speed_accuracy', row.speedAccuracy],
      ['course_accuracy', row.courseAccuracy],
      ['motion', row.motion],
      ['battery_level', row.batteryLevel],
      ['battery_state', row.batteryState],
      ['wifi', row.wifi],
    ]),
  };
}

function visitFeature(device: ExportDevice, visit: ExportVisit): object {
  return {
    type: 'Feature',
    geometry: point(visit.lon, visit.lat),
    properties: propertiesOf(
      ['kind', 'visit'],
      ['action', 'visit'],
      ['timestamp', visit.recordedAt],
      ['arrival_date', visit.arrivedAt],
      ['departure_date', visit.departedAt],
      ['horizontal_accuracy', visit.accuracy],
      ['device_id', device.deviceKey],
      ['device_name', device.name],
    ),
  };
}

/* A trip has no point of its own in this export: the trips of the hour rows carry none. */
function tripFeature(device: ExportDevice, trip: ExportTrip): object {
  return {
    type: 'Feature',
    geometry: null,
    properties: propertiesOf(
      ['kind', 'trip'],
      ['type', 'trip'],
      ['mode', trip.mode],
      ['start', trip.startedAt],
      ['end', trip.endedAt],
      ['distance', trip.distanceM],
      ['duration', trip.durationS],
      ['steps', trip.steps],
      ['stopped_automatically', trip.stoppedAutomatically],
      ['device_id', device.deviceKey],
      ['device_name', device.name],
    ),
  };
}

export function geojsonFormatter(): ExportFormatter {
  let written = 0;
  const features = (items: readonly object[]): string =>
    items
      .map((item) => {
        const separator = written === 0 ? '' : ',\n';
        written += 1;
        return separator + JSON.stringify(item);
      })
      .join('');
  return {
    contentType: 'application/geo+json; charset=utf-8',
    extension: 'geojson',
    begin: () => '{"type":"FeatureCollection","features":[\n',
    visits: (device, visits) => features(visits.map((visit) => visitFeature(device, visit))),
    trips: (device, trips) => features(trips.map((trip) => tripFeature(device, trip))),
    rows: (device, rows) => features(rows.map((row) => locationFeature(device, row))),
    endDevice: () => '',
    end: () => '\n]}\n',
  };
}
