/** One stored point as the export writes it (instants as ISO texts). */
export interface ExportRow {
  readonly recordedAt: string;
  readonly lat: number;
  readonly lon: number;
  readonly altitude: number | null;
  readonly speed: number | null;
  readonly course: number | null;
  readonly horizontalAccuracy: number | null;
  readonly verticalAccuracy: number | null;
  readonly speedAccuracy: number | null;
  readonly courseAccuracy: number | null;
  readonly motion: readonly string[];
  readonly batteryLevel: number | null;
  readonly batteryState: string | null;
  readonly wifi: string | null;
  readonly extra: Readonly<Record<string, unknown>> | null;
}

/** One visit as the export writes it. */
export interface ExportVisit {
  readonly recordedAt: string;
  readonly arrivedAt: string | null;
  readonly departedAt: string | null;
  readonly lat: number;
  readonly lon: number;
  readonly accuracy: number | null;
}

/** One finished trip as the export writes it. */
export interface ExportTrip {
  readonly startedAt: string;
  readonly endedAt: string;
  readonly mode: string;
  readonly distanceM: number;
  readonly durationS: number;
  readonly steps: number | null;
  readonly stoppedAutomatically: boolean;
}

/** The device a row belongs to, as the export names it: its plain id, its name and its key. */
export interface ExportDevice {
  readonly id: string;
  readonly name: string;
  readonly deviceKey: string;
}
