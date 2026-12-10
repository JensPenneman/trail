import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { availability } from "../src/app/availability";
import { AuthProblemNotice } from "../src/auth/AuthProblemNotice";

const SETTINGS_ADVICE = "Add a passkey on another device or address";

afterEach(() => {
  cleanup();
  // The suite serves every group (tests/setup.ts): put it back as it was.
  availability.passkeyLinks = true;
});

describe("the no-passkey notice", () => {
  it("advises the Settings row while passkey links are on", () => {
    availability.passkeyLinks = true;
    render(<AuthProblemNotice problem={{ kind: "no_passkey_for_origin" }} email="a@example.com" />);
    expect(screen.getByText(new RegExp(SETTINGS_ADVICE))).toBeInTheDocument();
  });

  it("does not point at a hidden Settings row while passkey links are off", () => {
    availability.passkeyLinks = false;
    render(<AuthProblemNotice problem={{ kind: "no_passkey_for_origin" }} email="a@example.com" />);
    expect(screen.queryByText(new RegExp(SETTINGS_ADVICE))).not.toBeInTheDocument();
    expect(screen.queryByText(/Settings/)).not.toBeInTheDocument();
    expect(
      screen.getByText("Ask the server’s admin to create a passkey link for this address."),
    ).toBeInTheDocument();
  });
});
