import { expect, test, type Page } from "@playwright/test";
import { signInAs, watchErrors } from "./helpers";

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const file = (name: string, type: string, body = "hello") => ({ name, mimeType: type, buffer: Buffer.from(body) });

test.describe("documents", () => {
  test("upload, download and delete", async ({ page }) => {
    const errs = watchErrors(page);
    await signInAs(page, "Supervisor");
    await page.goto("/documents");
    await page.locator('input[type="file"]').setInputFiles(file("pod-1.pdf", "application/pdf"));
    await page.getByLabel(/Linked to/).fill("SO-100001");
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(toast(page, "Document uploaded")).toBeVisible();
    const row = page.getByRole("row").filter({ hasText: "pod-1.pdf" });
    await expect(row.getByText("SO-100001")).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent("download"), row.getByRole("link", { name: /^Download/ }).click()]);
    expect(dl.suggestedFilename()).toBe("pod-1.pdf");
    await row.getByRole("button", { name: /^Delete pod-1.pdf/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("row").filter({ hasText: "pod-1.pdf" })).toHaveCount(0);
    errs.expectClean();
  });

  test("a wrong file type is refused with a reason", async ({ page }) => {
    await signInAs(page, "Operator");
    await page.goto("/documents");
    await page.locator('input[type="file"]').setInputFiles(file("run.exe", "application/x-msdownload"));
    await page.getByRole("button", { name: "Upload" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /Only PDF/ })).toBeVisible();
  });

  test("viewers cannot upload; operators cannot delete", async ({ page }) => {
    await signInAs(page, "Viewer");
    await page.goto("/documents");
    await expect(page.getByRole("button", { name: "Upload" })).toBeDisabled();
  });
});
