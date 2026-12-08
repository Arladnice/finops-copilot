import { expect, test } from "@playwright/test";

test("@smoke @critical renders FinOps Copilot workspace shell", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "FinOps Copilot" })).toBeVisible();
  await expect(page.getByText("AI Copilot (SSE-пайплайн)")).toBeVisible();
});
