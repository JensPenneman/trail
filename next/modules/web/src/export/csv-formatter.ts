import { csvField } from './csv-field.ts';
import type { ExportFormatter } from './export-formatter.ts';

const header = [
  'device_id',
  'device_name',
  'device_key',
  'recorded_at',
  'received_at',
  'lat',
  'lon',
  'altitude',
  'speed',
  'course',
  'horizontal_accuracy',
  'vertical_accuracy',
  'speed_accuracy',
  'course_accuracy',
  'motion',
  'battery_level',
  'battery_state',
  'wifi',
];

/**
 * The points as CSV with a header row and CRLF line ends (RFC 4180); `motion` values are joined with
 * ';'. One table holds one kind of row: visits and trips are in the GeoJSON (and visits in the GPX).
 */
export function csvFormatter(): ExportFormatter {
  return {
    contentType: 'text/csv; charset=utf-8',
    extension: 'csv',
    begin: () => `${header.join(',')}\r\n`,
    visits: () => '',
    trips: () => '',
    rows: (device, rows) =>
      rows
        .map(
          (row) =>
            `${[
              csvField(device.id),
              csvField(device.name),
              csvField(device.deviceKey),
              csvField(row.recordedAt),
              // The stored points hold no received time: the cell stays empty.
              '',
              csvField(row.lat),
              csvField(row.lon),
              csvField(row.altitude),
              csvField(row.speed),
              csvField(row.course),
              csvField(row.horizontalAccuracy),
              csvField(row.verticalAccuracy),
              csvField(row.speedAccuracy),
              csvField(row.courseAccuracy),
              csvField(row.motion.join(';')),
              csvField(row.batteryLevel),
              csvField(row.batteryState),
              csvField(row.wifi),
            ].join(',')}\r\n`,
        )
        .join(''),
    endDevice: () => '',
    end: () => '',
  };
}
