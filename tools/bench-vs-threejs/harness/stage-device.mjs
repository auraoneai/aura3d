// Remote staging only. installRoot is the worker's private package installation.
// root is the separate, arm-specific static server directory.
import { installedArm } from "./installed-arm.mjs";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fixtureIdentity } from "../visual/fixture-identity.mjs";

const hash = data => createHash("sha256").update(data).digest("hex");
const manifestBytes = readFileSync(new URL("../visual/manifest.json", import.meta.url));
const manifest = JSON.parse(manifestBytes);

export function checkInputs(arm, inputs) {
  const paths = inputs.map(p => p.replaceAll("\\", "/"));
  const aura = paths.some(p => /(?:^|\/)(?:@aura3d|packages\/engine)\//.test(p));
  const control = paths.some(p => /(?:^|\/)three\//.test(p));
  if (arm === "aura" ? !aura || control : arm !== "three" || !control || aura) {
    throw new Error("missing or mixed engine dependency graph");
  }
}

export async function stageDevice({ arm, root, id, installRoot, candidate, lockfileSha256, tarballSetSha256, tokens }) {
  if (!manifest.arms.includes(arm) || !manifest.scenes.some(s => s.id === id) ||
      !/^[a-f0-9]{40}$/.test(candidate) || ![lockfileSha256, tarballSetSha256].every(h => /^[a-f0-9]{64}$/.test(h)) ||
      !Number.isSafeInteger(tokens) || tokens < 1) throw new Error("invalid device build inputs");
  const installed = installedArm(arm, id, installRoot);
  const { fixtureSha256, assetsSha256, assets } = await fixtureIdentity(id, root);
  const metadata = { arm, id, candidate, lockfileSha256, tarballSetSha256, fixtureSha256,
    assetsSha256, comparator: manifest.comparator, manifestSha256: hash(manifestBytes), tokens };
  const load = arm === "aura" ? "loadAura" : "loadComparator";
  const compiled = await build({
    bundle: true, platform: "browser", format: "esm", target: "es2022", write: false, metafile: true,
    tsconfigRaw: {}, minifyWhitespace: true,
    stdin: { resolveDir: installed.root, contents: [
      installed.source,
      ...(arm === "three" ? ['export { createControlTargets } from ' +
        JSON.stringify(join(import.meta.dirname, "control-targets.mjs")) + ';'] : []),
      'export {createProbe} from ' + JSON.stringify(join(import.meta.dirname, "device-probe.mjs")) + ';',
      'export {fixture, ' + load + ' as load} from ' + JSON.stringify(resolve(import.meta.dirname, "../visual/fixtures", id, "fixture.mjs")) + ';',
      'export const metadata = ' + JSON.stringify(metadata) + ';'
    ].join("\n") }
  });
  const inputs = Object.keys(compiled.metafile.inputs);
  checkInputs(arm, inputs);
  installed.verify(inputs);
  if (compiled.outputFiles.length !== 1 || Object.values(compiled.metafile.outputs).some(o => o.imports.length)) {
    throw new Error("device must be a self-contained module");
  }
  mkdirSync(root, { recursive: true });
  const marker = join(root, "arm.txt");
  try { writeFileSync(marker, arm, { flag: "wx" }); }
  catch (error) {
    if (error.code !== "EEXIST" || readFileSync(marker, "utf8") !== arm) throw new Error("isolated arm directory required", { cause: error });
  }
  for (const { path, sha256 } of assets) {
    // Generated calibration assets are created by the fixture in the graph.
    if (path.startsWith("generated/")) continue;
    const file = join(root, path.replace(/^marketing\/public\//, ""));
    const source = path === "models/vesper-gt/coupe-mobile.glb" ? file : resolve(import.meta.dirname, "../../..", path);
    const data = readFileSync(source);
    if (hash(data) !== sha256) throw new Error("stale staged asset " + path);
    if (source !== file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
  }
  // Keep HTTP caching enabled for warm runs. Restrict network access at
  // document level instead of routing requests through Playwright.
  writeFileSync(join(root, "index.html"), `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: blob:; script-src 'self' blob: 'wasm-unsafe-eval'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'">
<link rel="icon" href="data:,"><title>Matched capture</title>`);
  for (const file of ["device.mjs", "device-gpu.mjs", "device-mobile.mjs", "matched-arm.mjs"]) {
    writeFileSync(join(root, file), readFileSync(new URL(file, import.meta.url)));
  }
  const bytes = compiled.outputFiles[0].contents;
  writeFileSync(join(root, id + ".mjs"), bytes);
  return { ...metadata, graphSha256: hash(bytes) };
}
