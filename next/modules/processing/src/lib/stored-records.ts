/** The members of a stored record the pass reads (the hour rows of tracks hold more). */
export interface StoredPosition {
  readonly recordedAt: string;
  readonly lat: number;
  readonly lon: number;
  readonly altitude: number | null;
  readonly speed: number | null;
  readonly horizontalAccuracy: number | null;
  readonly verticalAccuracy: number | null;
  readonly motion: readonly string[];
}
export interface StoredVisit {
  readonly recordedAt: string;
  readonly arrivedAt: string | null;
  readonly departedAt: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly horizontalAccuracy: number | null;
}
export interface StoredTrip {
  readonly startedAt: string;
  readonly endedAt: string;
  readonly mode: string;
}
