import { expect, type Page } from "@playwright/test";
import { served, skipUnlessServed } from "./support/availability";
import { openGroup } from "./support/mapControls";
import { overlandBatch } from "./support/overlandBatch";
import { sharingFriend } from "./support/sharingFriend";
import { test } from "./support/test";
import { uploadedDevice } from "./support/uploadedDevice";

/** How far the page is wider than the window (0 = no sideways scrolling). */
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.use({ viewport: { width: 320, height: 640 } });

test("nothing scrolls sideways on a 320 px wide screen", async ({ page, account }) => {
  // Every page, Settings' fifteen and a device's four included, each loaded by its address: a
  // long walk.
  test.slow();
  const device = await uploadedDevice(
    page,
    "A phone with a rather long name",
    overlandBatch(account.timezone),
  );
  // Each page with its data loaded: tables and lists are what could get too wide. A page whose
  // group the dashboard hides (src/app/availability.ts) is not visited; one it shows always is.
  const walk = [
    ["/", "People", "Me"],
    ["/?person=me", "People", "Timeline"],
    ["/?view=history&person=me", "People", "Summary, visits and trips"],
    ["/?view=heat&person=me", "People", "Heat: totals, busiest places", "heatmap"],
    ["/settings", "Settings", "Privacy & data"],
    ["/settings/profile", "Profile", "Time zone"],
    ["/settings/devices", "Devices", "30 points in total"],
    [`/settings/devices/${device.id}`, "A phone with a rather long name", "Overview"],
    [`/settings/devices/${device.id}/uploads`, "Uploads", "Overland"],
    [`/settings/devices/${device.id}/points`, "Raw points", "25 shown"],
    [`/settings/devices/${device.id}/tracking`, "Tracking settings", "Send with next upload"],
    [`/settings/devices/${device.id}/setup`, "Setup", "Recommended Overland settings"],
    ["/settings/passkeys", "Passkeys", "works on this address"],
    ["/settings/browsers", "Browsers", "This browser", "sessions"],
    ["/settings/sharing", "Sharing", "Nobody sees your location.", "sharing"],
    ["/settings/links", "Public links", "No links yet.", "publicLinks"],
    [
      "/settings/privacy/viewers",
      "Who viewed you",
      "Nobody looked in the last 30 days",
      "accessLog",
    ],
    ["/settings/privacy/access-log", "Access log", "Nothing recorded yet", "accessLog"],
    ["/settings/data", "Your data", "Delete a period"],
    ["/settings/tokens", "API tokens", "No active tokens."],
    ["/settings/mcp", "MCP", "Server address"],
    ["/settings/preferences", "Preferences", "Detail of the tracks"],
    ["/settings/notifications", "Notifications", "A phone with a rather long name"],
    ["/settings/about", "About", "Overland endpoint"],
    ["/no/such/page", "This trail goes nowhere", "Go to the map"],
  ] as const;
  for (const [path, heading, loaded, feature] of walk) {
    if (feature !== undefined && !served(feature)) continue;
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
    await expect(page.getByText(loaded).locator("visible=true").first()).toBeVisible();
    expect(await overflow(page), path).toBe(0);
  }
  // Nothing the Settings list shows is left out of the walk.
  await page.goto("/settings");
  const listed = await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  const walked = walk
    .filter(
      ([path, , , feature]) =>
        path.startsWith("/settings/") && (feature === undefined || served(feature)),
    )
    .map(([path]): string => path);
  expect(
    listed.filter((href) => href !== "/docs" && href !== null && !walked.includes(href)),
    "Settings pages missing from the walk",
  ).toEqual([]);
  await page.goto("/settings/devices?add=1");
  await page.getByRole("dialog").getByLabel("Name").fill("Narrow phone");
  await page.getByRole("dialog").getByRole("button", { name: "Add device" }).click();
  await expect(page.getByRole("dialog", { name: "Set up Narrow phone" })).toBeVisible();
  expect(await overflow(page), "the setup dialog").toBe(0);

  if (served("owntracks")) {
    // OwnTracks' setup: long URLs, a link per platform, two lists of settings.
    await page.goto("/settings/devices?add=1");
    const form = page.getByRole("dialog", { name: "Add a device" });
    await form.getByLabel("Name").fill("Narrow Pixel");
    await form.getByRole("radio", { name: /^OwnTracks/ }).check();
    expect(await overflow(page), "the add-device form with its apps").toBe(0);
    await form.getByRole("button", { name: "Add device" }).click();
    const setup = page.getByRole("dialog", { name: "Set up Narrow Pixel" });
    await expect(setup.getByRole("link", { name: "Open in OwnTracks" })).toBeVisible();
    expect(await overflow(page), "OwnTracks' setup").toBe(0);
    await setup.getByRole("radio", { name: "Significant changes" }).check();
    expect(await overflow(page), "OwnTracks' setup for an iPhone saving battery").toBe(0);
    await setup.getByRole("radio", { name: "Android" }).check();
    await expect(setup.getByText("Recommended OwnTracks settings on Android")).toBeVisible();
    expect(await overflow(page), "OwnTracks' setup for Android").toBe(0);
  }
});

test("the header fits a 320 px wide screen while the live stream is not open", async ({
  page,
  account,
}) => {
  // The stream is held back: the connection pill keeps its "Connecting" text and the freshness
  // line stays on screen, the widest state of the header.
  const isStream = (url: URL) => url.pathname === "/api/events";
  await page.route(isStream, () => {});
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings", exact: true }),
  ).toBeVisible();
  // Signed in as the account the fixture made: its name is in the header, on every width.
  await expect(page.getByText(account.displayName, { exact: true }).first()).toBeAttached();
  await expect(page.getByText("Connecting", { exact: true }).locator("visible=true")).toBeVisible();
  await expect(page.getByText(/^Updated /).locator("visible=true")).toBeVisible();
  expect(await overflow(page), "the header with the live stream not open").toBe(0);
});

test("the People page with someone who shares fits a 320 px wide screen", async ({
  page,
  account,
  openBrowser,
}) => {
  skipUnlessServed("sharing");
  // Two people with a phone each, six pages and the details opened: a long walk.
  test.slow();
  await uploadedDevice(page, "A phone with a rather long name", overlandBatch(account.timezone));
  const friend = await sharingFriend(openBrowser, account, "someone-with-a-long-name", {
    precision: "precise",
    historyDays: 7,
  });
  const name = friend.account.displayName;
  for (const [path, loaded, detail] of [
    ["/", name, null],
    ["/?person=me", "Timeline", "Me"],
    [`/?person=${friend.account.id}`, "Where they’ve been", name],
    [`/?view=history&person=${friend.account.id}`, "Summary", name],
    ["/", name, null],
    ["/?view=heat&person=me", "Heat: totals, busiest places", "Me"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
    // The list, or the detail of the person the address names.
    await expect(
      detail === null
        ? page.getByRole("list", { name: "Sharing with you", exact: true })
        : page.getByRole("region", { name: detail, exact: true }),
    ).toBeVisible();
    await expect(page.getByText(loaded).locator("visible=true").first()).toBeVisible();
    // The wide parts are in the folded groups: open them all before measuring.
    const folded = page.locator(".settings-group__toggle[aria-expanded=false]");
    const groups = await folded.count();
    for (let opened = 0; opened < groups; opened++) {
      await folded.first().click({ timeout: 10_000 });
      await expect(folded).toHaveCount(groups - opened - 1, { timeout: 10_000 });
    }
    expect(await overflow(page), path).toBe(0);
  }
  // Their detail and Me's, with each device and the terms of the share: they fit too.
  await page.goto(`/?view=history&person=${friend.account.id}`);
  await openGroup(page, /^Device \(1\) · What /);
  await expect(page.getByText("Last 7 days")).toBeVisible();
  expect(await overflow(page), "their detail").toBe(0);
  await page.goto("/?view=history&person=me");
  await expect(page.getByRole("link", { name: /^Your devices/ })).toBeVisible();
  expect(await overflow(page), "Me's detail").toBe(0);
});

test("the sign-in page fits a 320 px wide screen", { tag: "@signed-out" }, async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  expect(await overflow(page)).toBe(0);
});
