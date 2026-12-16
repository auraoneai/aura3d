import { defineConfig } from "vitest/config";
import { sourceAliases } from "../../vitest.config";

// Minimal config: resolves workspace `@aura3d/*` packages from source (matching
// root vitest.config.ts & vite.config.ts) without the dev-server asset plugins.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    server: { deps: { inline: [/^@aura3d\//, /^@aura3d$/] } }
  },
  resolve: { alias: sourceAliases }
});
