import { defineConfig } from "vitest/config";
import { sourceAliases } from "../../vitest.config";

// Route-local unit tests (simulation + art-direction audit). Reuses the repo's
// source aliases so @aura3d/* resolves to packages/*/src without a build.
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    server: { deps: { inline: [/^@aura3d\//, /^@aura3d$/] } }
  },
  resolve: { alias: sourceAliases }
});
