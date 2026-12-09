import { csvFormatter } from './csv-formatter.ts';
import type { ExportFormatter } from './export-formatter.ts';
import { geojsonFormatter } from './geojson-formatter.ts';
import { gpxFormatter } from './gpx-formatter.ts';

/** The formatter of a format the query names, for a download that starts at `now`. */
export function formatterFor(format: 'geojson' | 'gpx' | 'csv', now: Date): ExportFormatter {
  switch (format) {
    case 'geojson':
      return geojsonFormatter();
    case 'gpx':
      return gpxFormatter(now);
    case 'csv':
      return csvFormatter();
  }
}
