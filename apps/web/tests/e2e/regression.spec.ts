import { expect, type Page, test } from "@playwright/test";

async function loginAsOwner(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: /Owner\s+OWNER/i }).click();
  await expect(page.getByText("Acme SaaS Corp")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Gross Volume/i)).toBeVisible();
}

test.describe("FinOps Copilot regression flows", () => {
  test("@critical @regression anomaly drill-down updates URL filters and persists across reload", async ({ page }) => {
    await loginAsOwner(page);

    const anomalyCard = page
      .locator("div.rounded-xl")
      .filter({ has: page.locator("code", { hasText: "3ds_challenge_timeout" }) })
      .filter({ has: page.getByRole("button", { name: "Показать транзакции" }) })
      .first();

    await expect(anomalyCard).toBeVisible({ timeout: 15_000 });
    await anomalyCard.getByRole("button", { name: "Показать транзакции" }).click();

    await expect(page).toHaveURL(/status=FAILED/);
    await expect(page).toHaveURL(/segment=/);
    await expect(page).toHaveURL(/search=3ds_challenge_timeout/);

    const searchInput = page.getByLabel("Поиск транзакций");
    await expect(searchInput).toHaveValue("3ds_challenge_timeout");

    const statusGroup = page.getByRole("group", { name: "Фильтр по статусу транзакций" });
    await expect(statusGroup.getByRole("button", { name: "FAILED", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const tableRegion = page.getByRole("table", { name: "Таблица транзакций" });
    await expect(tableRegion).toBeVisible();
    await expect(tableRegion.getByText("3ds_challenge_timeout").first()).toBeVisible({ timeout: 15_000 });

    const filteredUrl = page.url();
    await page.reload();

    await expect(page.getByText("Acme SaaS Corp")).toBeVisible({ timeout: 15_000 });
    expect(page.url()).toBe(filteredUrl);
    await expect(searchInput).toHaveValue("3ds_challenge_timeout");
    await expect(statusGroup.getByRole("button", { name: "FAILED", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(tableRegion.getByText("3ds_challenge_timeout").first()).toBeVisible({ timeout: 15_000 });
  });

  test("@regression async BullMQ CSV export completes and downloads a .csv file", async ({ page }) => {
    await loginAsOwner(page);

    const statusGroup = page.getByRole("group", { name: "Фильтр по статусу транзакций" });
    await statusGroup.getByRole("button", { name: "FAILED", exact: true }).click();
    await expect(page).toHaveURL(/status=FAILED/);

    const exportButton = page.getByRole("button", { name: "Экспорт CSV" });
    await expect(exportButton).toBeEnabled();

    const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
    await exportButton.click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/i);
    await expect(page.getByText(/Готово \(\d+ строк\)/)).toBeVisible({ timeout: 10_000 });
  });

  test("@regression AI Copilot persists run history across reload, enforces VIEWER RBAC, and supports deletion", async ({
    page,
  }) => {
    await loginAsOwner(page);

    const copilotSection = page.locator("section").filter({
      has: page.getByRole("heading", { name: /AI Copilot/i }),
    });

    const uniquePrompt = `E2E история ${Date.now()}: почему выросли отказы в Enterprise?`;
    const promptInput = copilotSection.getByLabel("Запрос к AI Copilot");
    await promptInput.fill(uniquePrompt);
    await copilotSection.getByRole("button", { name: "Запустить расследование" }).click();

    await expect(copilotSection.getByText("Завершено")).toBeVisible({ timeout: 25_000 });
    await expect(copilotSection.getByText("История запусков")).toBeVisible({ timeout: 10_000 });

    const historyItem = copilotSection.locator("li").filter({ hasText: uniquePrompt }).first();
    await expect(historyItem).toBeVisible({ timeout: 10_000 });

    // Reload page and restore the persisted run from history
    await page.reload();
    await expect(page.getByText("Acme SaaS Corp")).toBeVisible({ timeout: 15_000 });
    await expect(historyItem).toBeVisible({ timeout: 15_000 });

    await historyItem.locator("button").first().click();
    await expect(historyItem.locator("button").first()).toHaveAttribute("aria-current", "true", { timeout: 10_000 });
    await expect(copilotSection.getByText("Отчёт расследования")).toBeVisible({ timeout: 10_000 });
    await expect(copilotSection.getByText("Завершено")).toBeVisible({ timeout: 10_000 });

    // Switch to VIEWER and verify run, delete, and CSV export controls are disabled/hidden
    const roleGroup = page.getByRole("group", { name: "Переключение роли" });
    await roleGroup.getByRole("button", { name: "VIEWER", exact: true }).click();
    await expect(page.getByText(/имеет доступ только на чтение/i)).toBeVisible({ timeout: 10_000 });
    await expect(copilotSection.getByRole("button", { name: "Запустить расследование" })).toBeDisabled();
    await expect(copilotSection.getByRole("button", { name: "Удалить запуск" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Экспорт CSV" })).toBeDisabled();

    // Switch back to OWNER and delete the created run
    await roleGroup.getByRole("button", { name: "OWNER", exact: true }).click();
    await expect(copilotSection.getByRole("button", { name: "Запустить расследование" })).toBeEnabled({
      timeout: 10_000,
    });
    await expect(historyItem).toBeVisible({ timeout: 10_000 });

    await historyItem.getByRole("button", { name: "Удалить запуск" }).click();
    await expect(copilotSection.locator("li").filter({ hasText: uniquePrompt })).toHaveCount(0, { timeout: 10_000 });
  });
});

test.describe("Mobile viewport layout smoke @regression @mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("renders login, KPI overview, and workspace cleanly at 390x844 without horizontal overflow", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "FinOps Copilot" })).toBeVisible();

    const loginOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(loginOverflow.scrollWidth).toBeLessThanOrEqual(loginOverflow.clientWidth + 2);

    await page.getByRole("button", { name: /Owner\s+OWNER/i }).click();
    await expect(page.getByText("Acme SaaS Corp")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Gross Volume/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Реестр транзакций/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /AI Copilot/i })).toBeVisible();

    const workspaceOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(workspaceOverflow.scrollWidth).toBeLessThanOrEqual(workspaceOverflow.clientWidth + 2);
    expect(pageErrors).toEqual([]);
  });
});
