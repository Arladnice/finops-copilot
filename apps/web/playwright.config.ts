import { defineConfig, devices } from "@playwright/test";

const shouldSkipWebServer = process.env.PLAYWRIGHT_SKIP_WEBSERVER === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  snapshotDir: "./tests/__snapshots__",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 4 : undefined,

  reporter: process.env.CI
    ? [
        ["github"],
        ["list"],
        ["junit", { outputFile: "test-results/results.xml" }],
        ["html", { outputFolder: "playwright-report" }],
      ]
    : [["list"], ["html", { open: "never" }]],

  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "smoke",
      use: { ...devices["Desktop Chrome"] },
      grep: /@smoke/,
      retries: 1,
    },
    {
      name: "critical",
      use: { ...devices["Desktop Chrome"] },
      grep: /@critical/,
      retries: 0,
    },
    {
      name: "regression",
      use: { ...devices["Desktop Chrome"] },
      grep: /@regression/,
    },
    {
      name: "mobile",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
      grep: /@mobile/,
    },
  ],

  ...(shouldSkipWebServer
    ? {}
    : {
        webServer: {
          command: process.env.CI ? "pnpm build && pnpm start" : "pnpm dev",
          url: "http://localhost:3000",
          reuseExistingServer: true,
          timeout: 180 * 1000,
          stdout: "pipe",
          stderr: "pipe",
        },
      }),
});
