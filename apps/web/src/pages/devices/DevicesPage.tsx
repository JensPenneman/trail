import { type DeviceStatus, deviceStatus } from "@trail/contracts/deviceStatus";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { isServed } from "../../app/availability";
import { activitySlots } from "../../devices/activitySlots";
import { useDeviceColors } from "../../devices/useDeviceColors";
import { useLiveState } from "../../live/useLiveState";
import { useActivity } from "../../queries/useActivity";
import { useConfig } from "../../queries/useConfig";
import { useDays } from "../../queries/useDays";
import { useDevices } from "../../queries/useDevices";
import { SettingsGroup } from "../../settings/SettingsGroup";
import { SettingsPage } from "../../settings/SettingsPage";
import { SettingsRow } from "../../settings/SettingsRow";
import { settingsPage } from "../../settings/settingsTree";
import { useNow } from "../../time/useNow";
import { useToday } from "../../time/useToday";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { LoadingBlock } from "../../ui/LoadingBlock";
import { Skeleton } from "../../ui/Skeleton";
import { AddDeviceDialog } from "./AddDeviceDialog";
import { DeviceCard } from "./DeviceCard";
import { LiveSummary } from "./LiveSummary";
import { UploadFeed } from "./UploadFeed";
import "./DevicesPage.css";

const defaultThresholds = { liveMinutes: 15, staleHours: 12 };
const activityHours = 48;
const activity48h = { hours: activityHours, deviceIds: null };
/**
 * The server sums a day up 10 s after the first upload of a run, and again for
 * the uploads that came after that pass (`DailyStatsScheduler`): while uploads
 * come in, the sums are asked for every 10 s, until a minute after the last.
 */
const dayStatsEveryMs = 10_000;
const uploadsRecentMs = 60_000;

/**
 * Settings › Devices: every phone of the signed-in person and the proof that
 * each keeps sending — how many are live and the last upload, a card per
 * device (status, last upload, trip, battery, movement, today's points and
 * distance, last position, 48 hours of activity) that leads to its page, the
 * feed of uploads as they arrive, and the way to add one (`?add=1` opens the
 * dialog).
 */
export function DevicesPage() {
  const [params, setParams] = useSearchParams();
  const devices = useDevices();
  const config = useConfig();
  const colors = useDeviceColors();
  const now = useNow(15_000);
  const today = useToday();
  const thresholds = config.data?.thresholds ?? defaultThresholds;
  const list = devices.data ?? [];
  const some = list.length > 0;
  // Today's sums per device (its distance) and the hours of the last two days, of every device.
  const day = useMemo(() => ({ from: today, to: today, deviceIds: null }), [today]);
  // An upload changes today's distance once the server has summed the day up again. When the
  // latest one reached this page counts by this browser's clock: the server's may run apart.
  const latestUpload = useLiveState().uploads[0]?.receivedAt;
  // One that came before this page opened is in the sums it loads first.
  const [arrived, setArrived] = useState<{ upload: string; at: number } | null>(() =>
    latestUpload === undefined ? null : { upload: latestUpload, at: Number.NEGATIVE_INFINITY },
  );
  if (latestUpload !== undefined && arrived?.upload !== latestUpload) {
    setArrived({ upload: latestUpload, at: Date.now() });
  }
  const uploading = arrived !== null && now - arrived.at < uploadsRecentMs;
  const days = useDays(some ? day : null, {
    refetchInterval: uploading ? dayStatsEveryMs : false,
  });
  const activity = useActivity(some ? activity48h : null);
  const statuses = useMemo(() => {
    const map = new Map<string, DeviceStatus>();
    for (const device of list) {
      map.set(device.id, deviceStatus(device.lastSeenAt, new Date(now), thresholds));
    }
    return map;
  }, [list, now, thresholds]);
  const distanceByDevice = new Map(
    (days.data?.days ?? [])
      .filter((entry) => entry.date === today)
      .map((entry) => [entry.deviceId, entry.distanceM]),
  );
  const adding = params.get("add") === "1";
  const setAdding = (open: boolean) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (open) next.set("add", "1");
        else next.delete("add");
        return next;
      },
      { replace: true },
    );

  return (
    <SettingsPage
      page="devices"
      description={
        <>
          <p>{settingsPage("devices").description}</p>
          {some ? <LiveSummary devices={list} statuses={statuses} /> : null}
        </>
      }
    >
      <SettingsGroup>
        <SettingsRow
          kind="action"
          icon="plus"
          tone="teal"
          label="Add device"
          onClick={() => setAdding(true)}
        />
      </SettingsGroup>

      {devices.isPending ? (
        <LoadingBlock label="Loading devices">
          <Skeleton height="14rem" />
          <Skeleton height="14rem" />
        </LoadingBlock>
      ) : devices.isError ? (
        <ErrorState
          title="Devices could not be loaded"
          error={devices.error}
          onRetry={() => void devices.refetch()}
          retrying={devices.isFetching}
        />
      ) : devices.data.length === 0 ? (
        <SettingsGroup title="Your devices" variant="card">
          <EmptyState
            icon="devices"
            title="No devices yet"
            level={3}
            action={
              <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
                Add your first device
              </Button>
            }
          >
            <p>Each phone gets its own access token, so you can see and manage them separately.</p>
          </EmptyState>
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup title="Your devices" variant="cards">
            {devices.data.map((device) => (
              <li key={device.id}>
                <DeviceCard
                  device={device}
                  status={statuses.get(device.id) ?? "never"}
                  thresholds={thresholds}
                  colorSlot={colors.slot(device.id)}
                  distanceTodayM={days.isPending ? null : (distanceByDevice.get(device.id) ?? 0)}
                  activity={
                    activity.data === undefined
                      ? null
                      : activitySlots(
                          activity.data.buckets,
                          device.id,
                          activity.data.to,
                          activityHours,
                        )
                  }
                  now={now}
                />
              </li>
            ))}
          </SettingsGroup>
          {days.isError ? (
            <ErrorState
              title="Today’s distances could not be loaded"
              error={days.error}
              onRetry={() => void days.refetch()}
              retrying={days.isFetching}
            />
          ) : null}
          <UploadFeed devices={devices.data} slotOf={colors.slot} />
        </>
      )}

      <SettingsGroup title="How it works" variant="card">
        <ol className="devices-page__steps">
          <li>
            Install a tracking app on the phone: <strong>Overland</strong> on an iPhone
            {isServed("owntracks") ? (
              <>
                , <strong>OwnTracks</strong> on an iPhone or an Android phone
              </>
            ) : null}
            {isServed("osmand") ? (
              <>
                , <strong>Traccar Client</strong> on an iPhone or an Android phone,{" "}
                <strong>OsmAnd</strong> or <strong>GPSLogger</strong> on Android
              </>
            ) : null}
            .{isServed("owntracks") || isServed("osmand") ? " All are free." : null}
          </li>
          <li>
            Add a device here, choose the app, and scan the code it shows or copy the values into
            the app.
          </li>
          <li>
            Each upload appears here within seconds, and the phone keeps anything it could not send
            until the next try.
          </li>
        </ol>
      </SettingsGroup>

      <AddDeviceDialog open={adding} onClose={() => setAdding(false)} />
    </SettingsPage>
  );
}
