import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { sourceAliases } from "../../vitest.config";

// Route-local unit tests (sim rules, socket assembly, art-direction audit). Reuses the repository's
// source aliases so `@aura3d/*` resolves to packages/*/src exactly as the root suite does.
export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: {
    include: ["apps/showcase-deep-recovery/tests/**/*.test.ts"],
    server: { deps: { inline: [/^@aura3d\//, /^@aura3d$/] } }
  },
  resolve: { alias: sourceAliases }
});
