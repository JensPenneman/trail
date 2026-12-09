import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createApiKeyRequestSchema } from "@trail/contracts/apiKey";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiToken, ids } from "./support/fixtures";
import { mockApi } from "./support/mockApi";
import { createTestQueryClient } from "./support/renderPage";
import { renderSettings } from "./support/renderSettings";
import { standardRoutes } from "./support/standardRoutes";

const NOW = "2026-12-09T10:00:00.000Z";
const DAY = 86_400_000;
const day = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
/** A made-up key of the contract's shape: `kwk_`, 26 and 52 base32 characters. */
const secret =
  "kwk_ujzdegxdncf32epf3dhodzdoci_s2jhtlgmxgedn73u55xtplpft7v4seh2kvj72ceuvw75efr6edt4";
const createdId = "01926f3e-6c93-7e5b-8a87-9102b3c4d5e6";
const createdKey = apiToken({
  id: createdId,
  name: "Calendar agent",
  hint: "d4e6",
  expiresAt: day(30 * DAY),
  createdAt: NOW,
  lastUsedAt: null,
});
const activeKey = apiToken();
const expiredKey = apiToken({
  id: ids.oldToken,
  name: "Old script",
  hint: "Pq3z",
  expiresAt: "2026-11-30T09:00:00.000Z",
  lastUsedAt: null,
  status: "expired",
});
const revokedKey = apiToken({
  id: "01926f3e-7d04-7a1c-9b2e-3f4a5b6c7d8e",
  name: "Old laptop",
  hint: "k8Lm",
  revokedAt: "2026-12-01T09:00:00.000Z",
  status: "revoked",
});

/** The clock of the page is fixed: only `Date` is faked, so the waits of the tests run as usual. */
function pinClock() {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
}

afterEach(() => vi.useRealTimers());

/** Opens the create dialog and fills it in, then sends it. */
async function createKey(person: ReturnType<typeof userEvent.setup>, name: string, expiry: string) {
  await person.click(await screen.findByRole("button", { name: "Create token" }));
  const dialog = await screen.findByRole("dialog", { name: "Create an API token" });
  await person.type(within(dialog).getByLabelText("Name"), name);
  await person.selectOptions(within(dialog).getByLabelText("Expires"), expiry);
  return dialog;
}

const sentPosts = (api: ReturnType<typeof mockApi>) =>
  api.calls.filter((call) => call.method === "POST" && call.path === "/api/me/tokens");

describe("Settings › API tokens: the list", () => {
  it("lists every key with its scope, its creation, expiry, last use and status, by the clock", async () => {
    pinClock();
    mockApi({
      ...standardRoutes(),
      "GET /api/me/tokens": { status: 200, body: { tokens: [activeKey, expiredKey, revokedKey] } },
    });
    renderSettings("/settings/tokens");
    const active = await screen.findByRole("list", { name: "Active tokens" });
    const key = within(active).getByRole("link", { name: /^Home Assistant/ });
    expect(key).toHaveAttribute("href", `/settings/tokens/${ids.token}`);
    expect(key).toHaveAccessibleName(/Scope read · Created .* · Expires .* · Last used /);
    expect(key).not.toHaveAccessibleName(/Active$/);
    const inactive = screen.getByRole("list", { name: "Expired and revoked" });
    expect(within(inactive).getByRole("link", { name: /^Old script/ })).toHaveAccessibleName(
      /Scope read · .* · Expired .* · Never used Expired$/,
    );
    expect(within(inactive).getByRole("link", { name: /^Old laptop/ })).toHaveAccessibleName(
      /Scope read · .* · Revoked .* Revoked$/,
    );
    expect(screen.queryByText(/Kept for/)).toBeNull();
  });

  it("creates nothing but a read key: the form has no template, device or address choice", async () => {
    pinClock();
    mockApi(standardRoutes());
    renderSettings("/settings/tokens");
    const person = userEvent.setup();
    const dialog = await createKey(person, "Calendar agent", "30-days");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(within(dialog).queryByRole("option", { name: "Never" })).toBeNull();
    expect(within(dialog).getByText("read", { selector: "code" })).toBeInTheDocument();
  });
});

describe("Settings › API tokens: creating a key", () => {
  const choices = [
    { expiry: "30-days", date: undefined, expiresAt: day(30 * DAY) },
    { expiry: "90-days", date: undefined, expiresAt: day(90 * DAY) },
    { expiry: "1-year", date: undefined, expiresAt: day(365 * DAY) },
    // The last day it works, to its end in the account's time zone (Brussels, summer time).
    { expiry: "date", date: "2027-06-30", expiresAt: "2027-06-30T21:59:59.999Z" },
  ];

  it.each(choices)("sends exactly name, read and the expiry for $expiry", async (choice) => {
    pinClock();
    const api = mockApi({
      ...standardRoutes(),
      "POST /api/me/tokens": { status: 201, body: { token: createdKey, secret } },
    });
    renderSettings("/settings/tokens");
    const person = userEvent.setup();
    const dialog = await createKey(person, "Calendar agent", choice.expiry);
    if (choice.date !== undefined) {
      fireEvent.change(within(dialog).getByLabelText("Last day it works"), {
        target: { value: choice.date },
      });
    }
    await person.click(within(dialog).getByRole("button", { name: "Create token" }));
    await screen.findByRole("dialog", { name: "Copy the token “Calendar agent”" });
    const [sent] = sentPosts(api);
    expect(sent?.body).toEqual({
      name: "Calendar agent",
      scopes: ["read"],
      expiresAt: choice.expiresAt,
    });
    expect(createApiKeyRequestSchema.parse(sent?.body)).toEqual(sent?.body);
  });

  it.each([
    ["a day in the past", "2026-12-08"],
    ["a day more than a year ahead", "2027-12-10"],
  ])("sends nothing for %s", async (_, date) => {
    pinClock();
    const api = mockApi(standardRoutes());
    renderSettings("/settings/tokens");
    const person = userEvent.setup();
    const dialog = await createKey(person, "Calendar agent", "date");
    fireEvent.change(within(dialog).getByLabelText("Last day it works"), {
      target: { value: date },
    });
    await person.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(
      await within(dialog).findByText("Pick a day from today up to a year ahead."),
    ).toBeInTheDocument();
    expect(sentPosts(api)).toEqual([]);
  });

  it("shows the secret once, and after the dialog closes it is in no cache, storage, address or page", async () => {
    pinClock();
    const queryClient = createTestQueryClient();
    mockApi({
      ...standardRoutes(),
      "POST /api/me/tokens": { status: 201, body: { token: createdKey, secret } },
    });
    renderSettings("/settings/tokens", { queryClient });
    const person = userEvent.setup();
    const form = await createKey(person, "Calendar agent", "30-days");
    await person.click(within(form).getByRole("button", { name: "Create token" }));
    const dialog = await screen.findByRole("dialog", { name: "Copy the token “Calendar agent”" });
    expect(within(dialog).getByDisplayValue(secret)).toBeInTheDocument();
    expect(within(dialog).getByText(/cannot be shown again/)).toBeInTheDocument();
    await person.click(within(dialog).getByRole("button", { name: "I have saved it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(document.body.innerHTML).not.toContain(secret);
    expect(window.location.href).not.toContain("kwk_");
    const cached = [
      ...queryClient.getQueryCache().getAll(),
      ...queryClient.getMutationCache().getAll(),
    ];
    expect(JSON.stringify(cached.map((entry) => entry.state))).not.toContain("kwk_");
    const stored = [...Object.keys(localStorage), ...Object.keys(sessionStorage)].map(
      (key) => `${localStorage.getItem(key) ?? ""}${sessionStorage.getItem(key) ?? ""}`,
    );
    expect(stored.join("")).not.toContain("kwk_");

    await person.click(screen.getByRole("button", { name: "Create token" }));
    const again = await screen.findByRole("dialog", { name: "Create an API token" });
    expect(within(again).queryByDisplayValue(secret)).toBeNull();
  });

  it.each([
    [
      "the limit of keys",
      409,
      { code: "conflict", message: "You have 100 active tokens. Revoke one to make another." },
    ],
    [
      "a signed-out session",
      401,
      { code: "unauthorized", message: "Your session has ended. Sign in again." },
    ],
  ])("shows the refusal of %s as a message, and makes no key", async (_, status, error) => {
    pinClock();
    mockApi({
      ...standardRoutes(),
      "POST /api/me/tokens": { status, body: { error } },
    });
    renderSettings("/settings/tokens");
    const person = userEvent.setup();
    const dialog = await createKey(person, "Calendar agent", "90-days");
    await person.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(await within(dialog).findByText(error.message)).toBeInTheDocument();
    expect(within(dialog).queryByDisplayValue(secret)).toBeNull();
  });

  it("puts the server's problem with the name on the name field", async () => {
    pinClock();
    mockApi({
      ...standardRoutes(),
      "POST /api/me/tokens": {
        status: 400,
        body: {
          error: {
            code: "validation_failed",
            message: "Check the form.",
            fields: { name: ["Name is refused."] },
          },
        },
      },
    });
    renderSettings("/settings/tokens");
    const person = userEvent.setup();
    const dialog = await createKey(person, "Calendar agent", "30-days");
    await person.click(within(dialog).getByRole("button", { name: "Create token" }));
    expect(await within(dialog).findByText("Name is refused.")).toBeInTheDocument();
  });
});

describe("Settings › API tokens: revoking a key", () => {
  it("revokes only after a confirmation, and the list then shows the key as revoked", async () => {
    pinClock();
    let revoked = false;
    const api = mockApi({
      ...standardRoutes(),
      "GET /api/me/tokens": () => ({
        status: 200,
        body: {
          tokens: [
            revoked ? { ...activeKey, revokedAt: NOW, status: "revoked" } : activeKey,
            expiredKey,
          ],
        },
      }),
      [`DELETE /api/me/tokens/${ids.token}`]: () => {
        revoked = true;
        return { status: 204 };
      },
    });
    renderSettings(`/settings/tokens/${ids.token}`);
    const person = userEvent.setup();
    await person.click(await screen.findByRole("button", { name: "Revoke token" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke “Home Assistant”?" });
    expect(api.calls.some((call) => call.method === "DELETE")).toBe(false);
    await person.click(within(dialog).getByRole("button", { name: "Revoke token" }));
    await waitFor(() => expect(api.calls.some((call) => call.method === "DELETE")).toBe(true));
    const deleted = api.calls.find((call) => call.method === "DELETE");
    expect(deleted?.path).toBe(`/api/me/tokens/${ids.token}`);
    await waitFor(() =>
      expect(
        Object.fromEntries(
          screen
            .getAllByRole("term")
            .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
        ),
      ).toMatchObject({ Status: "Revoked" }),
    );
    expect(screen.queryByRole("button", { name: "Revoke token" })).toBeNull();
  });
});
