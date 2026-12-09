import type { ExportDevice, ExportRow, ExportTrip, ExportVisit } from './export-types.ts';

/**
 * Turns an export into one file format; stateful, one instance per download. The visits and trips
 * of every device come first (GPX wants its waypoints before its tracks), then each device's points
 * come in pages.
 */
export interface ExportFormatter {
  readonly contentType: string;
  readonly extension: string;
  begin(): string;
  visits(device: ExportDevice, visits: readonly ExportVisit[]): string;
  trips(device: ExportDevice, trips: readonly ExportTrip[]): string;
  rows(device: ExportDevice, rows: readonly ExportRow[]): string;
  endDevice(device: ExportDevice): string;
  end(): string;
}
