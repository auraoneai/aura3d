import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import rootConfig from "../../vite.config";
const root = path.resolve(import.meta.dirname, "../..");
const local = path.resolve(import.meta.dirname);
export default defineConfig({
  root: local,
  base: "./",
  publicDir: path.join(local, "public"),
  plugins: rootConfig.plugins,
  resolve: {
    ...rootConfig.resolve,
    alias: [
      // Inside the repository, build from the package sources; elsewhere, from the installed engine.
      ...(existsSync(path.join(root, "packages/engine/src/public/index.ts")) ? [
        { find: /^@aura3d\/engine\/game\/capture$/, replacement: path.join(root, "packages/game/src/capture/index.ts") },
        { find: /^@aura3d\/engine\/game\/art$/, replacement: path.join(root, "packages/game/src/art/index.ts") },
        { find: /^@aura3d\/engine\/game\/util$/, replacement: path.join(root, "packages/game/src/util/index.ts") },
        { find: /^@aura3d\/engine\/game$/, replacement: path.join(root, "packages/game/src/index.ts") },
        { find: /^@aura3d\/game\/art$/, replacement: path.join(root, "packages/game/src/art/index.ts") },
        { find: /^@aura3d\/game$/, replacement: path.join(root, "packages/game/src/index.ts") },
        { find: /^@aura3d\/engine$/, replacement: path.join(root, "packages/engine/src/public/index.ts") }
      ] : []),
      ...(Array.isArray(rootConfig.resolve?.alias) ? rootConfig.resolve.alias : [])
    ]
  },
  server: { host: "127.0.0.1", port: 5181, strictPort: true, fs: { allow: [root] } },
  preview: { host: "127.0.0.1", port: 4181, strictPort: true },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true, rollupOptions: { input: path.join(local, "index.html") } }
});
