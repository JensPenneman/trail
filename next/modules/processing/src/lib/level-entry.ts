/** `[lon, lat, t, ...values]`. */
type LevelPoint = (number | null)[];

/** One served point: the level it reached (raw, or averaged by a pass), its place, and its fix's accuracy (raw only). */
export interface Entry {
  readonly t: number;
  readonly level: 'raw' | 'averaged';
  readonly point: LevelPoint;
  readonly accuracy: number | null;
}
