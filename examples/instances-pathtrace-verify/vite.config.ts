// Dedicated entry: `pnpm exec vite build --config examples/instances-pathtrace-verify/vite.config.ts` (workspace sources via the root aliases).
import rootConfig from "../../vite.config";
import { fileURLToPath } from "node:url";

export default {
  ...rootConfig,
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" }
};
