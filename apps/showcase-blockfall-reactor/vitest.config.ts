import { defineConfig } from "vitest/config";
import { sourceAliases } from "../../vitest.config";

// Route-local simulation and art-direction tests. The repo root config's
// source aliases map every @aura3d specifier to src/, so the tests run the
// same engine kits the route bundles.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    server: { deps: { inline: [/^@aura3d\//, /^@aura3d$/] } }
  },
  resolve: { alias: sourceAliases }
});
