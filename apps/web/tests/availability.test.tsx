import { cleanup, screen } from "@testing-library/react";
import type { RouteObject } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { availability, type FeatureGroup } from "../src/app/availability";
import { appRoutes } from "../src/app/createAppRouter";
import { PrimaryNav } from "../src/app/PrimaryNav";
import { settingsGroupsFor } from "../src/settings/settingsTree";
import { renderPage } from "./support/renderPage";

/** Whether a route with this path is among the routes, at any depth. */
function hasRoute(routes: readonly RouteObject[], path: string): boolean {
  return routes.some((route) => route.path === path || hasRoute(route.children ?? [], path));
}

/** The address of every row of Settings the signed-in person is shown, pages and external rows. */
const settingsAddresses = (): string[] =>
  settingsGroupsFor(true).flatMap(({ nodes }) =>
    nodes.map((node) => (node.kind === "page" ? node.path : node.href)),
  );

afterEach(() => {
  // The suite serves every group (tests/setup.ts): put each back as it was.
  for (const group of Object.keys(availability) as FeatureGroup[]) availability[group] = true;
});

describe("the availability of feature groups", () => {
  it("removes Insights from the navigation and the routes while it is off, and shows both when on", () => {
    availability.insights = false;
    renderPage(<PrimaryNav />, { path: "/", url: "/" });
    expect(screen.queryByRole("link", { name: "Insights" })).not.toBeInTheDocument();
    expect(hasRoute(appRoutes(), "insights")).toBe(false);
    cleanup();

    availability.insights = true;
    renderPage(<PrimaryNav />, { path: "/", url: "/" });
    expect(screen.getByRole("link", { name: "Insights" })).toHaveAttribute("href", "/insights");
    expect(hasRoute(appRoutes(), "insights")).toBe(true);
  });

  it("removes a Settings page, its row and its route while its group is off, and shows them when on", () => {
    availability.sharing = false;
    expect(settingsAddresses()).not.toContain("/settings/sharing");
    expect(hasRoute(appRoutes(), "sharing")).toBe(false);

    availability.sharing = true;
    expect(settingsAddresses()).toContain("/settings/sharing");
    expect(hasRoute(appRoutes(), "sharing")).toBe(true);
  });
});
