import type { Shadow } from './start-shadow.ts';

/** The content of each live hour row, by its row's hour text (as the test reads it with the keys). */
export async function contentOf(shadow: Shadow) {
  const rows = await shadow.rows('tracks.trackHour');
  return Object.fromEntries(
    rows
      .filter((row) => row.archivedAt === undefined)
      .map((row) => [String(row.hour), JSON.parse(String(row.content))]),
  ) as Record<
    string,
    { mark: number; positions: unknown[]; visits: unknown[]; trips: unknown[]; events: unknown[] }
  >;
}
