import path from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: "happy-dom",
    setupFiles: ["./tests/setup.ts"],
    include: ["./src/**/*.test.{ts,tsx}"],
    exclude: ["node_modules", ".next"],
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src/fsd"),
      "@pages": path.resolve(import.meta.dirname, "./src/fsd/pages"),
      "@widgets": path.resolve(import.meta.dirname, "./src/fsd/widgets"),
      "@features": path.resolve(import.meta.dirname, "./src/fsd/features"),
      "@entities": path.resolve(import.meta.dirname, "./src/fsd/entities"),
      "@shared": path.resolve(import.meta.dirname, "./src/fsd/shared"),
    },
  },
});
