import path from "node:path";
import { defineConfig } from "vite";
import workspace from "../../vite.config";

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: workspace.plugins,
  resolve: workspace.resolve,
  optimizeDeps: workspace.optimizeDeps,
  worker: { format: "es" },
  server: { fs: { allow: [path.resolve(import.meta.dirname, "../..")] } },
  build: { target: "es2022" }
});
