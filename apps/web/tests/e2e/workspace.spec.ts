import { expect, test } from "@playwright/test";

test.describe("FinOps Copilot full workspace E2E @regression", () => {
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

    // 2. Virtualized table & URL-synced status filter
    const tableRegion = page.getByRole("table", { name: "Таблица транзакций" });
    await expect(tableRegion).toBeVisible();

    await page.getByRole("button", { name: "FAILED", exact: true }).click();
    await expect(page).toHaveURL(/status=FAILED/);

    // 3. Launch AI Copilot SSE investigation
    await page.getByRole("button", { name: "Запустить расследование" }).click();
    await expect(page.getByText("Завершено")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("query_revenue_metrics").first()).toBeVisible();
    await expect(page.getByText("search_runbooks").first()).toBeVisible();
    await expect(page.getByText(/Итоги расследования FinOps Copilot/)).toBeVisible();

    // 4. Switch role to VIEWER and verify RBAC read-only guard
    await page.getByRole("button", { name: "VIEWER", exact: true }).click();
    await expect(page.getByText(/имеет доступ только на чтение/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Запустить расследование" })).toBeDisabled();
    await expect(page.getByText(/Журнал аудита доступен только для ролей OWNER и ANALYST/i)).toBeVisible();
  });
});
