import type { MigrateRow } from "./emit.js";
import { threeMappingFor } from "./mappings.js";

export interface ManualRoute {
  readonly id: "typed-glb" | "webgpu-compute";
  readonly constructs: readonly string[];
  readonly instructions: string;
  readonly commands?: readonly string[];
  readonly example: string;
}

// These examples are static. Never interpolate names or expressions from the input module.
const modelRoute = {
  id: "typed-glb",
  instructions: "Convert the licensed model offline to subject.glb. For exporters keep the original export step offline and prepare a separate GLB for playback. Replace the provenance placeholders before running these commands. Use the example in src/ and verify clips, materials and scale against the source.",
  commands: [
    'aura3d assets add ./subject.glb --name subject --type model --license "<license>" --license-url "<license URL>" --source-page "<source URL>" --download-url "<download URL>" --author "<author>" --retrieved-at "<ISO timestamp>"',
    "aura3d assets typegen",
    "aura3d assets validate --asset subject --source --no-placeholders --require-license"
  ],
  example: `import { model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";
export const world = scene().add(model(assets.subject));`
} as const;

const computeRoute = {
  id: "webgpu-compute",
  instructions: "Run inside an async function with a WebGPU app. This example increments 65 values twice. Replace the WGSL body, item count, data layout and step count with your own algorithm and verify the readback against the original.",
  example: `await app.ready();
if (!app.compute.available) throw new Error("WebGPU compute required");
const initial = new Float32Array(65);
const pipeline = app.compute.pipeline({
  wgsl: \`
    @group(0) @binding(0) var<storage, read> src: array<f32>;
    @group(0) @binding(1) var<storage, read_write> dst: array<f32>;
    @compute @workgroup_size(64)
    fn main(@builtin(global_invocation_id) id: vec3<u32>) {
      if (id.x < arrayLength(&src)) { dst[id.x] = src[id.x] + 1.0; }
    }
  \`,
  bindings: [{ binding: 0, type: "read-only-storage" }, { binding: 1, type: "storage" }]
});
let input, output;
try {
  input = app.compute.buffer({ data: initial });
  output = app.compute.buffer({ size: initial.byteLength });
  for (let step = 0; step < 2; step++) {
    app.compute.dispatch({ pipeline, bindings: { 0: input, 1: output }, items: [initial.length] });
    [input, output] = [output, input];
  }
  await app.compute.idle();
  return new Float32Array(await input.read());
} finally {
  input?.dispose();
  output?.dispose();
  pipeline.dispose();
}`
} as const;

export function manualRoutes(rows: readonly MigrateRow[]): ManualRoute[] {
  const models = new Set<string>();
  const kernels = new Set<string>();
  for (const { construct, mapping } of rows) {
    if (mapping !== "approximate" && mapping !== "none") continue;
    const entry = threeMappingFor(construct);
    if (!entry) continue;
    if (entry.target === "compute.pipeline") kernels.add(construct);
    else if (entry.target === "model" || (entry.mapping === "none" && /(?:Loader(?:\.load)?|Exporter)$/.test(construct))) {
      models.add(construct);
    }
  }
  const routes: ManualRoute[] = [];
  if (models.size) routes.push({ ...modelRoute, constructs: [...models].sort() });
  if (kernels.size) routes.push({ ...computeRoute, constructs: [...kernels].sort() });
  return routes;
}
