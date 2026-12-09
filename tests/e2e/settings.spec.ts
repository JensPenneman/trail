import { expect, type Page, type TestInfo } from "@playwright/test";
import { apiPaths } from "@trail/contracts/apiPaths";
import { publicConfigSchema } from "@trail/contracts/config";
import { adminStatePath } from "./support/adminState";
import { containing } from "./support/containing";
import { expectAccessible } from "./support/expectAccessible";
import { openMapOptions } from "./support/mapControls";
import { overlandBatch } from "./support/overlandBatch";
import { currentUser } from "./support/signUp";
import { test } from "./support/test";
import { uploadedDevice } from "./support/uploadedDevice";

/** On a phone the list of Settings is a page of its own; on wide screens it stands beside the page. */
const onPhone = (testInfo: TestInfo) => testInfo.project.name === "iphone";

const list = (page: Page) => page.getByRole("navigation", { name: "Settings" });
const title = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

test("Settings: the rows of every group with their values, and search", async ({
  page,
  account,
}, testInfo) => {
  expect(account.isAdmin).toBe(false);
  const config = publicConfigSchema.parse(await (await page.request.get(apiPaths.config)).json());
  await page.goto("/settings");
  if (onPhone(testInfo)) {
    await expect(page).toHaveURL(/\/settings$/);
    await expect(title(page, "Settings")).toBeVisible();
    await expect(page).toHaveTitle("Settings · Trail");
  } else {
    // Beside the list, the first page opens with it.
    await expect(page).toHaveURL(/\/settings\/profile$/);
    await expect(title(page, "Profile")).toBeVisible();
    await expect(list(page).getByRole("link", { name: "Profile" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  const groups = list(page).getByRole("list");
  await expect(groups).toHaveCount(4);
  await expect(list(page).getByRole("list", { name: "Account" }).getByRole("link")).toHaveCount(4);
  for (const [name, path] of [
    ["Profile", "/settings/profile"],
    ["Devices", "/settings/devices"],
    ["Passkeys", "/settings/passkeys"],
    ["Browsers", "/settings/browsers"],
    ["Sharing", "/settings/sharing"],
    ["Public links", "/settings/links"],
    ["Who viewed you", "/settings/privacy/viewers"],
    ["Access log", "/settings/privacy/access-log"],
    ["Your data", "/settings/data"],
    ["API tokens", "/settings/tokens"],
    ["MCP", "/settings/mcp"],
    ["API reference", "/docs"],
    ["Preferences", "/settings/preferences"],
    ["Notifications", "/settings/notifications"],
    ["About", "/settings/about"],
  ] as const) {
    await expect(
      list(page).getByRole("link", { name: new RegExp(`^${name}`) }),
      name,
    ).toHaveAttribute("href", path);
  }
  await expect(list(page).getByRole("link", { name: "Accounts" })).toHaveCount(0);
  await expect(list(page).getByRole("link", { name: "Passkeys" })).toHaveAccessibleName(/ 1$/);
  await expect(list(page).getByRole("link", { name: "Browsers" })).toHaveAccessibleName(/ 1$/);
  await expect(list(page).getByRole("link", { name: "About" })).toHaveAccessibleName(
    containing(config.version),
  );
  // This server sends no alerts (no ALERT_NTFY_URL).
  await expect(list(page).getByRole("link", { name: "Notifications" })).toHaveAccessibleName(
    / Off$/,
  );
  await expectAccessible(page, "the list of Settings");

  const search = page.getByRole("searchbox", { name: "Search Settings" });
  // The magnifier has room of its own, and the focused field the accent's edge, as every field.
  const room = await search.evaluate((input) => {
    const icon = input.parentElement?.querySelector(".settings-search__icon");
    const textStart =
      input.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(input).paddingLeft);
    return textStart - (icon?.getBoundingClientRect().right ?? Number.POSITIVE_INFINITY);
  });
  expect(room).toBeGreaterThanOrEqual(0);
  await search.focus();
  const accent = await search.evaluate((input) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--color-accent)";
    input.after(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect
    .poll(() => search.evaluate((input) => getComputedStyle(input).borderTopColor))
    .toBe(accent);
  await search.fill("zzz");
  await expect(page.getByText("No settings match “zzz”.")).toBeVisible();
  await search.fill("gpx");
  const results = page.getByRole("list", { name: "Results" });
  await expect(results.getByRole("link", { name: "Export" })).toHaveAccessibleName(
    containing("Privacy & data › Your data"),
  );
  await expect(list(page)).toHaveCount(0);
  await expectAccessible(page, "search results in Settings");
  await search.fill("export");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/settings\/data#export$/);
  await expect(title(page, "Your data")).toBeVisible();
  // Focus lands on the part the address names, which is in view.
  const exportHeading = page.getByRole("heading", { level: 2, name: "Export" });
  await expect(exportHeading).toBeFocused();
  await expect(exportHeading).toBeInViewport();
});

test("going deeper and back, by address and through the browser's history", async ({
  page,
  account,
}, testInfo) => {
  expect(account.id).toBeTruthy();
  if (onPhone(testInfo)) {
    await page.goto("/settings");
    await list(page).getByRole("link", { name: "Passkeys" }).click();
  } else {
    await page.goto("/settings/profile");
    await list(page).getByRole("link", { name: "Passkeys" }).click();
  }
  await expect(page).toHaveURL(/\/settings\/passkeys$/);
  await expect(title(page, "Passkeys")).toBeFocused();
  const passkeys = page.getByRole("list", { name: "Your passkeys" });
  const passkey = passkeys.getByRole("link").first();
  const name = ((await passkey.getAttribute("aria-labelledby")) ?? "").split(" ")[0];
  const passkeyName = (await page.locator(`[id="${name}"]`).textContent()) ?? "";
  await passkey.click();
  await expect(title(page, passkeyName)).toBeFocused();
  await expect(page).toHaveTitle(`${passkeyName} · Passkeys · Settings · Trail`);

  // Back goes back in the history, and focus returns to the row it came from.
  await page.getByRole("link", { name: "Back to Passkeys" }).click();
  await expect(page).toHaveURL(/\/settings\/passkeys$/);
  await expect(passkeys.getByRole("link", { name: passkeyName })).toBeFocused();
  await page.goForward();
  await expect(title(page, passkeyName)).toBeVisible();
  await page.goBack();
  await expect(title(page, "Passkeys")).toBeVisible();

  // Opened by its address, the page's way back leads to the page above it.
  await page.goto(page.url().replace(/\/passkeys$/, "/browsers"));
  await expect(title(page, "Browsers")).toBeVisible();
  if (onPhone(testInfo)) {
    await page.getByRole("link", { name: "Back to Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(title(page, "Settings")).toBeVisible();
  } else {
    // Beside the list, a page of the list has no way back of its own.
    await expect(page.getByRole("link", { name: "Back to Settings" })).toBeHidden();
  }

  // Anchors of the single Settings page of 0.2 and the accounts' old address still lead somewhere.
  await page.goto("/settings#browsers");
  await expect(page).toHaveURL(/\/settings\/browsers$/);
  await expect(title(page, "Browsers")).toBeVisible();
  await page.goto("/settings#link");
  await expect(page).toHaveURL(/\/settings\/passkeys#passkey-link$/);
  await expect(
    page.getByRole("heading", { name: "Add a passkey on another device or address" }),
  ).toBeInViewport();
  await page.goto("/settings/people");
  await expect(page).toHaveURL(onPhone(testInfo) ? /\/settings$/ : /\/settings\/profile$/);
  await page.goto("/settings/elsewhere");
  await expect(title(page, "This trail goes nowhere")).toBeVisible();
});

test("the account's preferences are what the map opens with", async ({ page, account }) => {
  await uploadedDevice(page, "Preferred phone", overlandBatch(account.timezone));
  const config = publicConfigSchema.parse(await (await page.request.get(apiPaths.config)).json());
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/settings/preferences");
  const style = page.getByRole("combobox", { name: "Map style" });
  await expect(style).toHaveValue("auto");
  await style.selectOption("dark");
  await expect(page.getByText("Map style saved: Dark.")).toBeAttached();
  await page.getByRole("combobox", { name: "Detail of the tracks" }).selectOption("raw");
  await expect(page.getByText("Detail of the tracks saved: Raw.")).toBeAttached();
  await page.getByRole("switch", { name: "Your own activity" }).check();
  await expect(page.getByText("The access log lists your own activity too.")).toBeAttached();
  // What was not set reads as its default: the heatmap counts points, the paths are coloured by mode.
  expect((await currentUser(page)).preferences).toEqual({
    mapStyle: "dark",
    level: "raw",
    heat: "points",
    color: "mode",
    showOwnActivity: true,
  });

  // A dark map on a light system: the preference, not Auto.
  const dark = page.waitForRequest(config.mapStyles.dark);
  await page.goto("/?view=history");
  await dark;
  await openMapOptions(page);
  const styles = page.getByRole("group", { name: "Map style" });
  await expect(styles.getByRole("radio", { name: "Dark" })).toBeChecked();
  await expect(
    page.getByRole("group", { name: "Detail of the tracks" }).getByRole("radio", { name: "Raw" }),
  ).toBeChecked();

  // A choice on the map wins on this browser, until a preference is saved here again.
  await styles.getByRole("radio", { name: "Light" }).click();
  await expect(page).toHaveURL(/[?&]style=light/);
  await page.goto("/?view=history");
  await openMapOptions(page);
  await expect(styles.getByRole("radio", { name: "Light" })).toBeChecked();
  await page.goto("/settings/preferences");
  await page.getByRole("combobox", { name: "Map style" }).selectOption("auto");
  await expect(page.getByText("Map style saved: Auto.")).toBeAttached();
  await page.goto("/?view=history");
  await openMapOptions(page);
  await expect(styles.getByRole("radio", { name: "Auto" })).toBeChecked();
});

test("the administrators' page is theirs alone", async ({
  page,
  account,
  openBrowser,
}, testInfo) => {
  expect(account.isAdmin).toBe(false);
  await page.goto("/settings/accounts");
  await expect(page).toHaveURL(onPhone(testInfo) ? /\/settings$/ : /\/settings\/profile$/);
  await expect(list(page).getByRole("link", { name: "Accounts" })).toHaveCount(0);

  const admin = await openBrowser({ storageState: adminStatePath });
  test.skip(
    !(await currentUser(admin.page)).isAdmin,
    "The server's first account belongs to someone else",
  );
  await admin.page.goto(onPhone(testInfo) ? "/settings" : "/settings/profile");
  const accounts = list(admin.page).getByRole("link", { name: "Accounts" });
  await expect(list(admin.page).getByRole("list", { name: "Admin" })).toBeVisible();
  await accounts.click();
  await expect(admin.page).toHaveURL(/\/settings\/accounts$/);
  await expect(title(admin.page, "Accounts")).toBeFocused();
  await expect(admin.page.getByRole("heading", { name: "Accounts on this server" })).toBeVisible();
  await expectAccessible(admin.page, "Settings › Accounts");
  // Accounts lived at /settings/people in 0.3.
  await admin.page.goto("/settings/people");
  await expect(admin.page).toHaveURL(/\/settings\/accounts$/);
});
