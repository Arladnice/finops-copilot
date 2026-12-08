export default {
  "apps/web/{app,src}/**/*.{ts,tsx}": () => "pnpm --filter @finops/web lint",
  "apps/api/src/**/*.ts": () => "pnpm --filter @finops/api lint",
  "packages/shared/src/**/*.ts": () => "pnpm --filter @finops/shared lint",
  "**/*.{ts,tsx,md,json,yml,yaml}": "prettier --write --ignore-unknown",
};
