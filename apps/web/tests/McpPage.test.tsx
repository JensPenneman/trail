import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "./support/mockApi";
import { renderSettings } from "./support/renderSettings";
import { standardRoutes } from "./support/standardRoutes";

describe("Settings › MCP", () => {
  it("gives the address from the origin, the header, the four read-only tools and no old prefix", async () => {
    mockApi(standardRoutes());
    renderSettings("/settings/mcp", { wide: true });
    expect(await screen.findByRole("heading", { level: 1, name: "MCP" })).toBeInTheDocument();

    expect(screen.getByLabelText("Server address")).toHaveValue(`${window.location.origin}/mcp`);
    expect(screen.getByText("Authorization: Bearer kwk_…")).toBeInTheDocument();

    for (const name of ["list_devices", "get_current_location", "get_timeline", "get_visits"]) {
      expect(screen.getByText(name, { selector: "code" })).toBeInTheDocument();
    }

    expect(document.body.textContent).not.toContain("trlk_");
  });
});
