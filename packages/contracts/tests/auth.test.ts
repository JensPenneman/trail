import { describe, expect, it } from "vitest";
import { apiPaths } from "../src/apiPaths";
import { passkeyLinkTokenRequestSchema } from "../src/auth";

describe("passkey link routes", () => {
  it("post the check and the start to routes of their own", () => {
    expect(apiPaths.auth.passkeyLink).toBe("/api/auth/link");
    expect(apiPaths.auth.linkStart).toBe("/api/auth/link/start");
  });

  it("keep the invite address of a link token in its path", () => {
    expect(apiPaths.auth.link("abc")).toBe("/api/auth/link/abc");
  });
});

describe("passkey link request", () => {
  it("takes the token in the body, from 1 to 256 characters", () => {
    expect(passkeyLinkTokenRequestSchema.parse({ token: "pkl_abc" })).toEqual({ token: "pkl_abc" });
    expect(passkeyLinkTokenRequestSchema.safeParse({ token: "" }).success).toBe(false);
    expect(passkeyLinkTokenRequestSchema.safeParse({ token: "a".repeat(256) }).success).toBe(true);
    expect(passkeyLinkTokenRequestSchema.safeParse({ token: "a".repeat(257) }).success).toBe(false);
  });
});
