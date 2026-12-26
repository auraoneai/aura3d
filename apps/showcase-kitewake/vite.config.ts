import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import workspace from "../../vite.config";

const publicDir = path.resolve(import.meta.dirname, "../../public");
const sky = "hdri/autumn_field_puresky_1k.hdr";

export default defineConfig({
  publicDir,
  root: import.meta.dirname,
  base: "./",
  plugins: [workspace.plugins ?? [], {
    name: "kitewake-sky",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: sky, source: readFileSync(path.join(publicDir, sky)) });
    }
  }],
  resolve: workspace.resolve,
  optimizeDeps: workspace.optimizeDeps,
  worker: { format: "es" },
  server: { fs: { allow: [path.resolve(import.meta.dirname, "../..")] } },
  build: { copyPublicDir: false, target: "es2022" }
});
