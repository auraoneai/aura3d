import { describe, expect, it } from "vitest";
import { createThreeCompatCompatibilityWarnings } from "../../../packages/aura3d-cli/src/migrate-three/CompatibilityWarnings";
import { THREE_TO_A3D_MAPPINGS } from "../../../packages/aura3d-cli/src/migrate-three/mappings";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";

const loads = ["MMDLoader", "TDSLoader", "AMFLoader", "IFCLoader"];
const exportsOffline = ["GLTFExporter", "OBJExporter", "PLYExporter", "STLExporter", "USDZExporter", "DRACOExporter", "ColladaExporter"];
const cases: [string, string, string, RegExp][] = [
  ...loads.map((name): [string, string, string, RegExp] =>
    [name, `import { ${name} as Reader } from "three/addons/loaders/${name}.js";`, "new Reader();", /convert .*GLB offline/]),
  ["MMDLoader.load", 'import { MMDLoader } from "three/addons/loaders/MMDLoader.js";',
    'const reader = new MMDLoader();\r\nreader.load("dance.pmx", onReady);', /assets add.*model\(assets.key\)/],
  ...exportsOffline.map((name): [string, string, string, RegExp] =>
    [name, `import { ${name} as Writer } from "three/addons/exporters/${name}.js";`, "new Writer().parse(scene, save);", /offline build step.*assets add/]),
  ["GPUComputationRenderer", 'import { GPUComputationRenderer as Kernel } from "three/addons/misc/GPUComputationRenderer.js";',
    "new Kernel(16, 16, renderer);", /WGSL.*app.compute.dispatch/],
  ["ComputeNode", 'import { compute as run } from "three/tsl";', "run(kernel, 64);", /WGSL.*app.compute.dispatch/]
];

describe("atomic unsupported module migrations", () => {
  it("covers every none mapping with a concrete use site", () => {
    expect(cases.map(([name]) => name).sort()).toEqual(
      THREE_TO_A3D_MAPPINGS.filter(row => row.mapping === "none").map(row => row.construct).sort());
  });
  it.each(cases)("retains mixed source and identifies the remedy for %s", (construct, binding, operation, remedy) => {
    const prefix = 'import * as THREE from "three";\r\nconst group = new THREE.Group();\r\n';
    expect(portThreeModule(prefix).rewrittenConstructs).toBe(1);
    const source = prefix + binding + "\r\n// keep the original operation\r\n" + operation + "\r\n";
    const result = portThreeModule(source);
    expect(result.code).toBe(source);
    expect(result.rewrittenConstructs).toBe(0);
    expect(result.rows.every(row => row.mapping !== "exact")).toBe(true);
    const issue = result.rows.find(row => row.construct === construct);
    expect(issue).toMatchObject({ line: construct === "MMDLoader.load" ? 6 : 5, mapping: "none" });
    expect(issue?.note).toMatch(remedy);
    expect(portThreeModule(result.code)).toEqual(result);
  });

  it.each([
    ["MMDLoader.load", 'new T.MMDLoader().load("model.pmx", onReady);'],
    ["ComputeNode", "new T.ComputeNode(operation, 42);"],
    ["ComputeNode", "T.compute(operation, 42);"],
    ["GLTFExporter", "new T.Vector3(new T.GLTFExporter(), 1, 2);"],
    ["OBJExporter", 'import { OBJExporter } from "three/addons/exporters/OBJExporter.js";']
  ])("does not drop %s when an exact port exists", (construct, statement) => {
    const source = 'import * as T from "three"; const group = new T.Group();\n' + statement;
    const result = portThreeModule(source);
    expect(result.code).toBe(source);
    expect(result.rows).toContainEqual(expect.objectContaining({ construct, mapping: "none", line: 2 }));
  });

  it("describes device selection, dual-backend graphs and the manual compute route", () => {
    const warnings = createThreeCompatCompatibilityWarnings(
      'import { compute as kernel } from "three/tsl"; new WebGPURenderer(); new MeshStandardNodeMaterial();'
    );
    const message = (code: string) => warnings.find(row => row.code === code)?.message;
    expect(message("webgpu-flagged")).toMatch(/backend: "webgpu".*WebGL2 and WebGPU.*roughnessNode/);
    expect(message("compute-webgpu-only")).toMatch(/app.compute.available.*WGSL.*app.compute.dispatch/);
    expect(message("wgsl-webgpu-only")).toContain("GLSL and WGSL");
    expect(warnings.map(row => row.message).join(" ")).not.toMatch(/mounts WebGL2|A3D_QR_WEBGPU|GLSL only/);
    expect(createThreeCompatCompatibilityWarnings("function compute() {}")).toEqual([]);
  });
});
