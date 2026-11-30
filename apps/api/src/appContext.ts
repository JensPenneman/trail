import type { Pool } from "pg";
import type { Logger } from "pino";
import type { Basemap } from "./basemap/basemap";
import type { Config } from "./config/config";
import type { DataAccessRecorder } from "./dataAccess/dataAccessRecorder";
import type { Database } from "./db/database";
import type { EventBus } from "./events/eventBus";
import type { ProcessingListener } from "./events/processingListener";
import type { AlertSender } from "./jobs/alert";
import type { BackgroundTasks } from "./lib/backgroundTasks";
import type { IngestMeter } from "./load/ingestMeter";
import type { Mirror } from "./mirror/mirror";
import type { ProcessingService } from "./processing/processingService";
import type { RequestStats } from "./requests/requestStats";
import type { SharingState } from "./sharing/sharingState";
import type { DailyStatsScheduler } from "./stats/dailyStatsScheduler";
import type { ApiTokenVerifier } from "./v1/apiTokens";

/** Everything a route or job needs; built once by the entry point (or a test). */
export interface AppContext {
  config: Config;
  logger: Logger;
  pool: Pool;
  db: Database;
  bus: EventBus;
  dailyStats: DailyStatsScheduler;
  background: BackgroundTasks;
  /** Accepted uploads per minute, for the load line (docs/perf/README.md). */
  ingestMeter: IngestMeter;
  /** How long this process's requests take per route, for `/api/health/requests` (docs/architecture.md §8.10). */
  requests: RequestStats;
  /** Null when no ntfy topic is configured. */
  alerts: AlertSender | null;
  /** Resolves API tokens for `/api/v1`: the `api_tokens` table, or a stand-in in tests. */
  apiTokens: ApiTokenVerifier;
  /** Location processing: averaged, mapped and inferred levels (docs/architecture.md §17). */
  processing: ProcessingService;
  /** What passes finished, in whichever process they ran, onto the bus (docs/architecture.md §9). */
  processingListener: ProcessingListener;
  /** The sharing grid key and every owner's shares for the live fan-out (docs/architecture.md §8.5). */
  sharing: SharingState;
  /** Who read or changed whose data: the data access log (docs/architecture.md §8.8). */
  dataAccess: DataAccessRecorder;
  /** The basemap `/map/*` serves from the map data volume (docs/architecture.md §14). */
  basemap: Basemap;
  /** The mirror to the shadow (docs/operations.md, "The mirror"); null unless its variables are valid. */
  mirror: Mirror | null;
}
