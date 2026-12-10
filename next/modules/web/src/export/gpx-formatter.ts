import { escapeXml } from './escape-xml.ts';
import type { ExportFormatter } from './export-formatter.ts';
import type { ExportDevice, ExportVisit } from './export-types.ts';

/* The same rule as the map's track gap: a recording that paused for longer than this starts a new segment. */
const gapSeconds = 600;

/** A visit as a waypoint at its arrival, with the stay in its description. */
function waypoint(device: ExportDevice, visit: ExportVisit): string {
  const stay = [
    visit.arrivedAt === null ? null : `arrived ${visit.arrivedAt}`,
    visit.departedAt === null ? null : `left ${visit.departedAt}`,
  ].filter((part) => part !== null);
  const description = stay.length === 0 ? '' : `<desc>${escapeXml(stay.join(', '))}</desc>`;
  const time = escapeXml(visit.arrivedAt ?? visit.recordedAt);
  return (
    `<wpt lat="${visit.lat}" lon="${visit.lon}"><time>${time}</time>` +
    `<name>${escapeXml(`Visit · ${device.name}`)}</name>${description}<type>visit</type></wpt>\n`
  );
}

/**
 * GPX 1.1: the visits as waypoints (which GPX puts before the tracks), then one `<trk>` per device
 * (named after it) with a `<trkseg>` per continuous stretch. GPX has no notion of trips.
 */
export function gpxFormatter(exportedAt: Date): ExportFormatter {
  let trackOpen = false;
  let previousSeconds = 0;
  return {
    contentType: 'application/gpx+xml; charset=utf-8',
    extension: 'gpx',
    begin: () =>
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Trail" xmlns="http://www.topografix.com/GPX/1/1" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
      'xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">\n' +
      `<metadata><name>Trail export</name><time>${exportedAt.toISOString()}</time></metadata>\n`,
    visits: (device, visits) => visits.map((visit) => waypoint(device, visit)).join(''),
    trips: () => '',
    rows: (device, rows) => {
      let out = '';
      for (const row of rows) {
        const seconds = Date.parse(row.recordedAt) / 1000;
        if (!trackOpen) {
          out += `<trk><name>${escapeXml(device.name)}</name><trkseg>\n`;
          trackOpen = true;
        } else if (seconds - previousSeconds > gapSeconds) {
          out += '</trkseg><trkseg>\n';
        }
        previousSeconds = seconds;
        const elevation = row.altitude === null ? '' : `<ele>${row.altitude}</ele>`;
        const time = escapeXml(row.recordedAt);
        out += `<trkpt lat="${row.lat}" lon="${row.lon}">${elevation}<time>${time}</time></trkpt>\n`;
      }
      return out;
    },
    endDevice: () => {
      if (!trackOpen) return '';
      trackOpen = false;
      return '</trkseg></trk>\n';
    },
    end: () => '</gpx>\n',
  };
}
