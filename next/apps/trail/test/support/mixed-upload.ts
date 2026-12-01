import { feature, upload } from './upload-kit.ts';

const at = (time: string) => `2026-11-30T${time}Z`;
// Overland's own property names, as the phone sends them.
const named = (...entries: [string, string][]) => Object.fromEntries(entries);

/** One record of each of the four kinds in the hour 10, and one that is none, around 10:00 to 10:30. */
export const mixedUpload = upload(
  feature(at('10:05:00')),
  feature(at('10:30:00')),
  {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10.1, 20.1] },
    properties: named(
      ['action', 'visit'],
      ['timestamp', at('10:10:00')],
      ['arrival_date', at('09:50:00')],
      ['departure_date', at('10:08:00')],
    ),
  },
  {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10.5, 20.5] },
    properties: { action: 'did_enter_background', timestamp: at('10:15:00') },
  },
  {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10.2, 20.2] },
    properties: {
      type: 'trip',
      start: at('10:20:00'),
      end: at('10:25:00'),
      timestamp: at('10:25:00'),
    },
  },
  { properties: { timestamp: 'broken' } },
);

/** The times (ISO, milliseconds) the deletion tests delete between. */
export const range = { from: '2026-11-30T10:00:00.000Z', to: '2026-11-30T10:30:00.000Z' };
