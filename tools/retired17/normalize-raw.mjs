// Normalize a raw idol mesh.glb with the exact generator parameters (idol.json settings).
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const cliRoot = resolve(process.cwd(), "packages/aura3d-cli");
const tsx = await import("tsx/esm/api").catch(() => null);
const mod = tsx
  ? await tsx.tsImport(pathToFileURL(resolve(cliRoot, "src/commands/asset-post/normalize.ts")).href, import.meta.url)
  : await import(pathToFileURL(resolve(cliRoot, "dist/commands/asset-post/normalize.js")).href);

const [input, output, provPath] = process.argv.slice(2);
const prov = JSON.parse(readFileSync(provPath, "utf8"));
const settings = prov.settings ?? {};
const result = await mod.normalizeGlb(input, output, {
  front: settings.front ?? "+x",
  size: settings.size,
  yawDeg: settings.yawDeg ?? 0,
  keepScale: Boolean(prov.rig),
  provenance: { generator: "idol", key: prov.key, reexport: "model_glb" },
  projectDir: process.cwd(),
});
console.log(JSON.stringify({ input, output, normalized: result }, null, 1));
