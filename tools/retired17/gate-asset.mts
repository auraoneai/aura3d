// Read-only G1–G11 admission evaluation for one manifest entry (no manifest/typegen writes).
// Uses the same exported gate + measurement functions as `assets admit`.
// Usage: npx tsx --tsconfig tsconfig.base.json tools/retired17/gate-asset.mts <route-dir> <id>[,<id>...]
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { readAssetManifest } from "../../packages/aura3d-cli/src/asset-manifest.js";
import { hasStylizedFlatApproval } from "../../packages/aura3d-cli/src/admission/artDirection.js";
import { runAdmissionGates } from "../../packages/aura3d-cli/src/admission/gates.js";
import { admissionModelFromGltf, readAdmissionGltf } from "../../packages/aura3d-cli/src/admission/glb.js";
import { measureAdmissionInputs } from "../../packages/aura3d-cli/src/commands/prd05/admit.js";

const [routeArg, idsArg] = process.argv.slice(2);
if (!routeArg || !idsArg) {
  console.error("usage: gate-asset.mts <route-dir> <id>[,<id>...]");
  process.exit(2);
}
const projectDir = resolve(routeArg);
const repoRoot = process.cwd();
const manifest = readAssetManifest(projectDir);
const out: unknown[] = [];
for (const id of idsArg.split(",")) {
  const entry = manifest.assets.find((a) => a.id === id);
  if (!entry) { out.push({ id, error: "not in manifest" }); continue; }
  const file = resolve(projectDir, entry.derived?.outputPath ?? entry.outputPath);
  if (!existsSync(file)) { out.push({ id, error: `missing ${file}` }); continue; }
  const glb = readAdmissionGltf(file);
  const model = admissionModelFromGltf(glb.json);
  const measured = await measureAdmissionInputs(projectDir, entry, model, glb.json, glb.bin, file, repoRoot);
  const checks = runAdmissionGates(model, {
    id: entry.id,
    role: entry.role,
    quality: entry.quality,
    sourcePath: entry.provenance?.sourcePath ?? entry.source,
    generationProvider: entry.provenance?.generation?.provider,
    derivedPresent: entry.derived !== undefined,
    stylizedFlatApproved: hasStylizedFlatApproval(projectDir, entry),
    artDirection: entry.artDirection,
  }, measured);
  out.push({ id, file: entry.derived?.outputPath ?? entry.outputPath, checks: checks.map((c) => ({ gate: c.gate, verdict: c.verdict, message: c.message })) });
}
console.log(JSON.stringify(out));
