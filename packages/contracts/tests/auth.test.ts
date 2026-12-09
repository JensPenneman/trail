import { describe, expect, it } from "vitest";
import { apiPaths } from "../src/apiPaths";

describe("passkey link routes", () => {
  it("post the check and the start to routes of their own", () => {
    expect(apiPaths.auth.passkeyLink).toBe("/api/auth/link");
    expect(apiPaths.auth.linkStart).toBe("/api/auth/link/start");
  });

  it("keep the invite address of a link token in its path", () => {
    expect(apiPaths.auth.link("abc")).toBe("/api/auth/link/abc");
  });
});
