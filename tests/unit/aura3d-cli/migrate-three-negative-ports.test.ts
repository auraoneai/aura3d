import { expect, it } from "vitest";
import { THREE_TO_A3D_MAPPINGS } from "../../../packages/aura3d-cli/src/migrate-three/mappings";
import { portThreeModule } from "../../../packages/aura3d-cli/src/migrate-three/portModule";

const manual = THREE_TO_A3D_MAPPINGS.filter(row => row.mapping === "none");
it("covers each unsupported loader, exporter and compute case", () => {
  expect(manual.map(row => row.construct).sort()).toEqual([
    "AMFLoader", "ColladaExporter", "ComputeNode", "DRACOExporter", "GLTFExporter",
    "GPUComputationRenderer", "IFCLoader", "MMDLoader", "MMDLoader.load", "OBJExporter",
    "PLYExporter", "STLExporter", "TDSLoader", "USDZExporter"
  ]);
});

it.each(manual)("preserves a mixed module and reports the remedy for $construct", ({ construct }) => {
  const statement = construct === "MMDLoader.load"
    ? 'const loader = new THREE.MMDLoader(); loader.load("model.pmd");'
    : "new THREE." + construct + "();";
  const source = 'import * as THREE from "three";\nconst v = new THREE.Vector3(1, 2, 3);\n' + statement;
  const result = portThreeModule(source);
  expect(result.code).toBe(source);
  expect(result.rewrittenConstructs).toBe(0);
  expect(result.rows.some(row => row.mapping === "exact")).toBe(false);
  const diagnostic = result.rows.find(row => row.construct === construct);
  expect(diagnostic).toMatchObject({ mapping: "none", line: 3 });
  expect(diagnostic?.note).toMatch(/comput/i.test(construct) ? /WGSL.*dispatch/i : /GLB.*assets add/i);
});
