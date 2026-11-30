/**
 * The two large uploads of the fixtures, made by a rule so that no megabytes sit in the repository.
 * Production's reader and database were run on exactly these texts (see overland-fixtures.json).
 */

const start = Date.UTC(2026, 10, 30, 10, 30, 0);

/** 5,000 records, one second apart over an hour and a half: the most records an upload may have. */
export function mostRecordsUpload(): string {
  const locations = Array.from({ length: 5000 }, (_, index) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10 + index / 100_000, 20 + index / 100_000] },
    properties: { timestamp: new Date(start + index * 1000).toISOString(), speed: index % 7 },
  }));
  return JSON.stringify({ locations });
}

/** 5,000 records padded to just under 5 MiB, as much as production's route takes (5 MiB): the largest upload. */
export function largestUpload(): string {
  const locations = Array.from({ length: 5000 }, (_, index) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [10 + index / 100_000, 20 + index / 100_000] },
    properties: {
      timestamp: new Date(start + index * 1000).toISOString(),
      note: `${index}`.padEnd(900, 'x'),
    },
  }));
  return JSON.stringify({ locations });
}
