// Dedicated entry: `pnpm exec vite build --config examples/formats-verify/vite.config.ts` (workspace sources via the root aliases).
// Every file under `fixtures/formats/` is served same-origin at `./fixtures/<format>/<file>` in dev and copied to
// `dist/fixtures/` on build; nothing else from `fixtures/` is shipped.
import rootConfig from "../../vite.config";
import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";

const fixtures = fileURLToPath(new URL("../../fixtures/formats/", import.meta.url));
const outDir = fileURLToPath(new URL("./dist/", import.meta.url));

export default {
  ...rootConfig,
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [
    ...rootConfig.plugins,
    {
      name: "formats-verify-fixtures",
      configureServer(server: ViteDevServer) {
        server.middlewares.use((request: IncomingMessage, response: ServerResponse, next: () => void) => {
          const urlPath = decodeURIComponent((request.url ?? "").split("?")[0] ?? "");
          const at = urlPath.indexOf("/fixtures/");
          if (at < 0) { next(); return; }
          const found = resolve(fixtures, urlPath.slice(at + "/fixtures/".length));
          if (!found.startsWith(fixtures.replace(/[\\/]$/, "") + sep) || !existsSync(found) || !statSync(found).isFile()) { next(); return; }
          response.setHeader("Content-Type", "application/octet-stream");
          createReadStream(found).pipe(response);
        });
      },
      closeBundle() {
        cpSync(fixtures, resolve(outDir, "fixtures"), { recursive: true });
      }
    }
  ],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" }
};
