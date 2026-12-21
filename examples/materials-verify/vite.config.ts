// Dedicated entry: `pnpm exec vite build --config examples/materials-verify/vite.config.ts` -> examples/materials-verify/dist,
// served at /materials-verify/. The studio HDRI is copied next to the page so the built route needs no dev middleware.
import rootConfig from "../../vite.config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const hdri = fileURLToPath(new URL("../../public/hdri/studio_small_08_1k.hdr", import.meta.url));

export default {
  ...rootConfig,
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [
    ...((rootConfig as { plugins?: unknown[] }).plugins ?? []),
    {
      name: "materials-verify-hdri",
      generateBundle(this: { emitFile(file: { type: "asset"; fileName: string; source: Uint8Array }): void }) {
        this.emitFile({ type: "asset", fileName: "hdri/studio_small_08_1k.hdr", source: readFileSync(hdri) });
      }
    }
  ],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" }
};
