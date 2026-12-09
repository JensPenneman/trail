import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "../src/api/queryKeys";
import { InvitePage } from "../src/pages/invite/InvitePage";
import { LinkPage } from "../src/pages/link/LinkPage";
import { NotFoundPage } from "../src/pages/notFound/NotFoundPage";
import { user } from "./support/fixtures";
import { mockApi } from "./support/mockApi";
import { createTestQueryClient, renderPage } from "./support/renderPage";

const registration = vi.hoisted(() => ({ start: vi.fn() }));

vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/browser")>()),
  // jsdom has no WebAuthn; these screens only need to know that it would work.
  browserSupportsWebAuthn: () => true,
  startRegistration: (options: unknown) => registration.start(options),
}));

const token = "inv_4b8c1d2e3f405162738495a6b7c8d9e0";
const passkeyToken = "pkl_9f1e2d3c4b5a69788796a5b4c3d2e1f0";
const inFiveDays = new Date(Date.now() + 5 * 86_400_000).toISOString();
const linkAccount = { kind: "passkey", email: "jens@example.com", expiresAt: inFiveDays };

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("public pages", () => {
  it("pre-fills the address an invitation is bound to", async () => {
    mockApi({
      [`GET /api/auth/link/${token}`]: {
        status: 200,
        body: { kind: "invite", email: "lotte@example.com", expiresAt: inFiveDays },
      },
    });
    renderPage(<InvitePage />, { path: "/invite/:token", url: `/invite/${token}` });
    expect(await screen.findByDisplayValue("lotte@example.com")).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Create account with a passkey" })).toBeEnabled();
  });

  it("explains a used or expired link", async () => {
    mockApi({
      [`GET /api/auth/link/${token}`]: {
        status: 404,
        body: { error: { code: "link_invalid", message: "Link expired" } },
      },
    });
    renderPage(<InvitePage />, { path: "/invite/:token", url: `/invite/${token}` });
    expect(await screen.findByText("This link can’t be used")).toBeInTheDocument();
  });

  it("shows the account of a passkey link, checked with the token in the body", async () => {
    window.history.replaceState(null, "", `/link#${passkeyToken}`);
    const addressBar: string[] = [];
    const { calls } = mockApi({
      "POST /api/auth/link": () => {
        addressBar.push(window.location.pathname + window.location.hash);
        return { status: 200, body: linkAccount };
      },
    });
    renderPage(<LinkPage />, { path: "/link", url: "/link" });
    expect(await screen.findByText("jens@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create passkey and sign in" })).toBeInTheDocument();
    expect(addressBar).toEqual(["/link"]);
    expect(window.location.hash).toBe("");
    expect(calls).toEqual([
      expect.objectContaining({
        method: "POST",
        path: "/api/auth/link",
        body: { token: passkeyToken },
      }),
    ]);
    expect(calls.some((call) => call.url?.includes(passkeyToken))).toBe(false);
  });

  it("posts the token of the link to the start of the passkey", async () => {
    window.history.replaceState(null, "", `/link#${passkeyToken}`);
    const { calls } = mockApi({
      "POST /api/auth/link": { status: 200, body: linkAccount },
      "POST /api/auth/link/start": {
        status: 404,
        body: { error: { code: "link_invalid", message: "Link expired" } },
      },
    });
    renderPage(<LinkPage />, { path: "/link", url: "/link" });
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Create passkey and sign in" }));
    expect(await screen.findByText("This link can’t be used")).toBeInTheDocument();
    const start = calls.find((call) => call.path === "/api/auth/link/start");
    expect(start).toMatchObject({ method: "POST", body: { token: passkeyToken } });
    expect(calls.some((call) => call.url?.includes(passkeyToken))).toBe(false);
  });

  it("shows a passkey answer on the invite address as an invalid link, with no navigation", async () => {
    const { calls } = mockApi({
      [`GET /api/auth/link/${token}`]: { status: 200, body: linkAccount },
    });
    renderPage(<InvitePage />, { path: "/invite/:token", url: `/invite/${token}` });
    expect(await screen.findByText("This link can’t be used")).toBeInTheDocument();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create account with a passkey" })).toBeNull();
    expect(window.location.href).not.toContain(token);
    expect(calls).toHaveLength(1);
  });

  it("asks nothing for a link without a fragment and says it can't be used", async () => {
    window.history.replaceState(null, "", "/link");
    const { calls } = mockApi({});
    renderPage(<LinkPage />, { path: "/link", url: "/link" });
    expect(await screen.findByText("This link can’t be used")).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("explains a passkey link that was used or has expired", async () => {
    window.history.replaceState(null, "", `/link#${passkeyToken}`);
    mockApi({
      "POST /api/auth/link": {
        status: 404,
        body: { error: { code: "link_invalid", message: "Link expired" } },
      },
    });
    renderPage(<LinkPage />, { path: "/link", url: "/link" });
    expect(await screen.findByText("This link can’t be used")).toBeInTheDocument();
  });

  it("reads a fresh link pasted into the open page and clears the address bar", async () => {
    const nextToken = "pkl_0a1b2c3d4e5f60718293a4b5c6d7e8f9";
    window.history.replaceState(null, "", `/link#${passkeyToken}`);
    let checks = 0;
    const { calls } = mockApi({
      "POST /api/auth/link": () => {
        checks += 1;
        return {
          status: 200,
          body: checks === 1 ? linkAccount : { ...linkAccount, email: "sam@example.com" },
        };
      },
    });
    renderPage(<LinkPage />, { path: "/link", url: "/link" });
    expect(await screen.findByText("jens@example.com")).toBeInTheDocument();
    window.location.hash = nextToken;
    expect(await screen.findByText("sam@example.com")).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(window.location.pathname).toBe("/link");
    const checked = calls.filter((call) => call.path === "/api/auth/link");
    expect(checked.map((call) => call.body)).toEqual([
      { token: passkeyToken },
      { token: nextToken },
    ]);
    expect(calls.some((call) => call.url?.includes(nextToken))).toBe(false);
  });

  it("keeps the link whose passkey is being created, and signs in as that account", async () => {
    const otherToken = "pkl_0a1b2c3d4e5f60718293a4b5c6d7e8f9";
    const ceremonyId = "7f9c2b1e-4d3a-4e5f-8a6b-9c0d1e2f3a4b";
    window.history.replaceState(null, "", `/link#${passkeyToken}`);
    let finishRegistration!: (value: unknown) => void;
    registration.start.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRegistration = resolve;
      }),
    );
    const { calls } = mockApi({
      "POST /api/auth/link": { status: 200, body: linkAccount },
      "POST /api/auth/link/start": {
        status: 200,
        body: {
          ceremonyId,
          options: { challenge: "Y2hhbGxlbmdl", rp: { id: "localhost", name: "Trail" } },
        },
      },
      "POST /api/auth/finish": { status: 200, body: { user, created: false } },
    });
    const queryClient = createTestQueryClient();
    renderPage(<LinkPage />, { path: "/link", url: "/link", queryClient });
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Create passkey and sign in" }));
    await waitFor(() => expect(registration.start).toHaveBeenCalledTimes(1));
    window.location.hash = otherToken;
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(window.location.pathname).toBe("/link");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("jens@example.com")).toBeInTheDocument();
    finishRegistration({
      id: "credential",
      rawId: "credential",
      type: "public-key",
      response: {},
      clientExtensionResults: {},
    });
    await waitFor(() => expect(queryClient.getQueryData(queryKeys.session)).toEqual(user));
    const checked = calls.filter((call) => call.path === "/api/auth/link");
    expect(checked.map((call) => call.body)).toEqual([{ token: passkeyToken }]);
    const started = calls.filter((call) => call.path === "/api/auth/link/start");
    expect(started.map((call) => call.body)).toEqual([{ token: passkeyToken }]);
    expect(calls.some((call) => call.url?.includes(otherToken))).toBe(false);
    expect(calls.some((call) => JSON.stringify(call.body ?? null).includes(otherToken))).toBe(
      false,
    );
  });

  it("never applies the answer of a check still pending to a fragment that arrived meanwhile", async () => {
    const otherToken = "pkl_0a1b2c3d4e5f60718293a4b5c6d7e8f9";
    window.history.replaceState(null, "", `/link#${passkeyToken}`);
    let answer!: (value: { status: number; body: unknown }) => void;
    const { calls } = mockApi({
      "POST /api/auth/link": () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    renderPage(<LinkPage />, { path: "/link", url: "/link" });
    await waitFor(() => expect(answer).toBeDefined());
    window.location.hash = otherToken;
    await waitFor(() => expect(window.location.hash).toBe(""));
    await new Promise((resolve) => setTimeout(resolve, 20));
    answer({ status: 200, body: linkAccount });
    expect(await screen.findByText("jens@example.com")).toBeInTheDocument();
    expect(screen.queryByText("sam@example.com")).toBeNull();
    const checked = calls.filter((call) => call.path === "/api/auth/link");
    expect(checked.map((call) => call.body)).toEqual([{ token: passkeyToken }]);
  });

  it("has a way back from an unknown address", () => {
    renderPage(<NotFoundPage />, { path: "/nope" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("This trail goes nowhere");
    expect(screen.getByRole("link", { name: "Go to the map" })).toHaveAttribute("href", "/");
  });
});
