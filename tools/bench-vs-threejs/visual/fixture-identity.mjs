// Run at staging and replay. Include shared loader modules, generated content,
// transformation code and the actual staged mobile derivative in the identity.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "../../..");
const base = fileURLToPath(new URL("./fixtures/", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url)));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = (value) => hash(JSON.stringify(value));

// Each family is a single source revision so edits to a shared dynamic import
// invalidate all its consumers. Declared dependencies are verified below.
const families = [["B01", "B02", "B10"], ["B03", "B04", "B05"], ["B06", "B07", "B08", "B09"]];
export async function fixtureIdentity(id, stagingRoot) {
  const scene = manifest.scenes.find((s) => s.id === id);
  const family = families.find((group) => group.includes(id));
  if (!scene || !family) throw new Error("unknown scene " + id);
  const source = family.flatMap((other) => readdirSync(join(base, other)).sort()
    .filter((file) => file.endsWith(".mjs") && !file.endsWith(".test.mjs"))
    .map((file) => ({ path: other + "/" + file, sha256: hash(readFileSync(join(base, other, file))) })));
  const bindings = await import(pathToFileURL(join(base, id, "fixture.mjs")).href);
  const { fixture } = bindings;
  if (fixture?.id !== id || JSON.stringify(fixture.masks) !== JSON.stringify(scene.masks) ||
    JSON.stringify(fixture.telemetry) !== JSON.stringify(scene.telemetry) ||
    !["loadAura", "loadComparator", "loadReference", "measureGates"].every((name) => typeof bindings[name] === "function")) {
    throw new Error("incomplete paired fixture " + id);
  }
  const assets = [];
  for (const asset of fixture.assets) {
    const { path, license, transform, sha256 } = asset;
    if (!path || !license || !transform || assets.some((a) => a.path === path)) throw new Error("invalid asset binding " + id);
    const bytes = asset.generate ? new Uint8Array(await asset.generate()) : readFileSync(join(root, path));
    if (hash(bytes) !== sha256) throw new Error("fixture bytes changed: " + path);
    assets.push({ path, license, transform, sha256 });
  }
  if (id === "B10") {
    const path = "models/vesper-gt/coupe-mobile.glb";
    const sha256 = hash(readFileSync(join(stagingRoot, path)));
    if (readFileSync(join(stagingRoot, path + ".sha256"), "utf8").trim() !== sha256) throw new Error("stale B10 derivative");
    const { license, transform } = assets[0];
    assets.push({ path, license, transform, sha256 });
  }
  return { fixtureSha256: digest({ id, source }), assetsSha256: digest(assets), assets, source };
}
