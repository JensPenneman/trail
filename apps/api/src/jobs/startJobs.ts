import type { AppContext } from "../appContext";
import { fillHeatDayLevels } from "../heatmap/fillHeatDayLevels";
import { fillHeatLevels } from "../heatmap/fillHeatLevels";
import { createMapDataRefresher } from "../mapdata/createMapDataRefresher";
import { startMapDataSchedule } from "../mapdata/mapDataSchedule";
import { createForwarder } from "../mirror/forwarder";
import { switchRefreshMs } from "../mirror/mirror";
import { checkSilentDevices } from "./checkSilentDevices";
import { intervalJob } from "./intervalJob";
import { loadLineJob } from "./loadLineJob";
import { oneOffJob } from "./oneOffJob";
import { pruneExpiredData } from "./pruneExpiredData";

export interface Jobs {
  stop(): Promise<void>;
}

/** The in-process schedule of docs/architecture.md §10 (single instance). */
export function startJobs(ctx: AppContext): Jobs {
  const { alerts } = ctx;
  const jobs = [
    intervalJob({
      name: "prune",
      intervalMs: 3_600_000,
      initialDelayMs: 30_000,
      logger: ctx.logger,
      task: async () => {
        const pruned = await pruneExpiredData(ctx.db, ctx.config);
        if (Object.values(pruned).some((count) => count > 0)) {
          ctx.logger.info({ pruned }, "expired data removed");
        }
      },
    }),
    // At every start: the heat levels a release added, or an older one left behind, are rebuilt.
    oneOffJob({
      name: "heat levels",
      delayMs: 5_000,
      logger: ctx.logger,
      task: async (signal) => {
        const days = await fillHeatDayLevels(ctx.db, ctx.logger, signal);
        if (!days.complete) ctx.logger.info(days, "heat days stopped before every device was done");
        const filled = await fillHeatLevels(ctx.db, ctx.logger, signal);
        if (!filled.complete) {
          ctx.logger.info(filled, "heat levels stopped before every device was done");
        } else if (filled.devices > 0) {
          ctx.logger.info(filled, "heat levels filled in");
        }
      },
    }),
    loadLineJob(ctx),
  ];
  const { mirror } = ctx;
  if (mirror !== null) {
    // The API role only (the worker never holds the key); a failure is logged, never thrown.
    const forwarder = createForwarder({ db: ctx.db, mirror, logger: mirror.logger });
    mirror.wake = () => {
      forwarder.drain().catch((error: unknown) => {
        ctx.logger.error({ err: error, job: "mirror forwarder" }, "background job failed");
      });
    };
    jobs.push(
      intervalJob({
        name: "mirror switch",
        intervalMs: switchRefreshMs,
        initialDelayMs: 5_000,
        logger: ctx.logger,
        task: () => mirror.refresh(),
      }),
      intervalJob({
        name: "mirror forwarder",
        intervalMs: 30_000,
        initialDelayMs: 15_000,
        logger: ctx.logger,
        task: forwarder.drain,
      }),
      { stop: forwarder.stop },
      // Failed outbox writes not yet recorded are recorded at stop.
      { stop: () => mirror.flush() },
    );
  }
  if (alerts !== null) {
    jobs.push(
      intervalJob({
        name: "silent devices",
        intervalMs: 5 * 60_000,
        initialDelayMs: 60_000,
        logger: ctx.logger,
        task: async () => {
          const sent = await checkSilentDevices({
            db: ctx.db,
            logger: ctx.logger,
            alerts,
            staleAfterHours: ctx.config.staleAfterHours,
          });
          if (sent > 0) ctx.logger.info({ sent }, "silent-device alerts sent");
        },
      }),
    );
  }
  // The map data of MAP_DATA_REGIONS: a look at the registry soon after the start, then
  // every MAP_DATA_REFRESH_DAYS (docs/design/self-hosted-maps.md §2.6).
  const { mapData } = ctx.config;
  const refresher = createMapDataRefresher({
    config: ctx.config,
    pool: ctx.pool,
    logger: ctx.logger,
  });
  // Not MAP_DATA_REGIONS alone: a basemap region pulled for the basemap counts too.
  if (refresher.regions().length > 0) {
    jobs.push(
      startMapDataSchedule({
        refresher: {
          regions: () => refresher.regions(),
          refresh: async (region, signal) => {
            const outcome = await refresher.refresh(region, signal);
            // A build pulled or removed: the basemap switches now, not at its next look.
            if (outcome.pulled !== null || outcome.removed.length > 0) await ctx.basemap.rescan();
            return outcome;
          },
        },
        refreshDays: mapData.refreshDays,
        logger: ctx.logger.child({ component: "mapdata" }),
      }),
    );
  }
  return {
    async stop() {
      await Promise.all(jobs.map((job) => job.stop()));
    },
  };
}
