import { expect } from "@playwright/test";
import { test } from "./support/test";

test.describe("passkeys", () => {
  test("can be added with another authenticator, renamed and deleted — except the last", async ({
    page,
    authenticator,
    account,
    consoleGuard,
  }) => {
    expect(account.email).toContain("@");
    await page.goto("/settings/passkeys");
    const rows = page.getByRole("list", { name: "Your passkeys" }).getByRole("link");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAccessibleName(/works on this address$/);

    // A security key; the built-in authenticator, which already holds a passkey, is not touched.
    const securityKey = await authenticator.addSecurityKey();
    await authenticator.setPresence(false);
    await page.getByRole("button", { name: "Add a passkey here" }).click();
    await expect(rows).toHaveCount(2);
    expect(await securityKey.passkeys()).toHaveLength(1);
    await authenticator.setPresence(true);

    // Each passkey has a page of its own: rename and delete are there.
    await rows.nth(1).click();
    await expect(page).toHaveURL(/\/settings\/passkeys\/[^/]+$/);
    await page.getByRole("button", { name: "Rename" }).click();
    const rename = page.getByRole("dialog", { name: "Rename passkey" });
    await rename.getByLabel("Name").fill("Security key");
    await rename.getByRole("button", { name: "Save" }).click();
    await expect(rename).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Security key" })).toBeVisible();

    await page.getByRole("button", { name: "Delete passkey" }).click();
    const remove = page.getByRole("dialog", { name: "Delete “Security key”?" });
    await remove.getByRole("button", { name: "Delete passkey" }).click();
    // Back to the list, which no longer has it.
    await expect(page).toHaveURL(/\/settings\/passkeys$/);
    await expect(rows).toHaveCount(1);

    // The server refuses to delete the only passkey left (409 last_passkey).
    consoleGuard.expectFailedResponse(409, /\/api\/me\/passkeys\/[^/]+$/);
    await rows.first().click();
    await page.getByRole("button", { name: "Delete passkey" }).click();
    const last = page.getByRole("dialog", { name: /^Delete “/ });
    await last.getByRole("button", { name: "Delete passkey" }).click();
    await expect(last.getByRole("alert")).toContainText("This is your only passkey");
    await expect(last.getByRole("button", { name: "Delete passkey" })).toBeDisabled();
    await last.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("link", { name: "Back to Passkeys" }).click();
    await expect(rows).toHaveCount(1);
  });
});
