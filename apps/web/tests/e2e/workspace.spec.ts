import { expect, test } from "@playwright/test";

test.describe("FinOps Copilot full workspace E2E @critical @regression", () => {
  test("logs in as OWNER, filters 52k transactions in URL, runs SSE AI Copilot, and checks VIEWER RBAC", async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Quick login as OWNER
    await page.getByRole("button", { name: /Owner\s+OWNER/i }).click();

    await expect(page.getByText("Acme SaaS Corp")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Gross Volume/i)).toBeVisible();
    await expect(page.getByText(/Обнаруженные аномалии/i)).toBeVisible();
    await expect(page.getByText("3ds_challenge_timeout").first()).toBeVisible({ timeout: 15_000 });

    // 2. Virtualized table, URL-synced status filter, and CSV export action
    const tableRegion = page.getByRole("table", { name: "Таблица транзакций" });
    await expect(tableRegion).toBeVisible();

    const exportCsvButton = page.getByRole("button", { name: "Экспорт CSV" });
    await expect(exportCsvButton).toBeVisible();
    await expect(exportCsvButton).toBeEnabled();

    await page.getByRole("button", { name: "FAILED", exact: true }).click();
    await expect(page).toHaveURL(/status=FAILED/);

    // 3. Launch AI Copilot SSE investigation (provider-agnostic assertions)
    const copilotSection = page.locator("section").filter({
      has: page.getByRole("heading", { name: /AI Copilot/i }),
    });

    await copilotSection.getByRole("button", { name: "Запустить расследование" }).click();
    await expect(copilotSection.getByText("Завершено")).toBeVisible({ timeout: 25_000 });

    // Verify tool trace steps, emitted widget, and persisted run history
    await expect(copilotSection.getByText("Трассировка шагов")).toBeVisible();
    await expect(copilotSection.getByText("query_revenue_metrics").first()).toBeVisible();
    await expect(copilotSection.getByText("search_runbooks").first()).toBeVisible();
    await expect(copilotSection.locator('svg[role="group"], svg[role="img"], table').first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(copilotSection.getByText("История запусков")).toBeVisible({ timeout: 10_000 });

    // 4. Switch role to VIEWER and verify RBAC read-only guard
    await page.getByRole("button", { name: "VIEWER", exact: true }).click();
    await expect(page.getByText(/имеет доступ только на чтение/i)).toBeVisible({ timeout: 10_000 });
    await expect(copilotSection.getByRole("button", { name: "Запустить расследование" })).toBeDisabled();
    await expect(copilotSection.getByRole("button", { name: "Удалить запуск" })).toHaveCount(0);
    await expect(exportCsvButton).toBeDisabled();
    await expect(page.getByText(/Журнал аудита доступен только для ролей OWNER и ANALYST/i)).toBeVisible();
  });
});
