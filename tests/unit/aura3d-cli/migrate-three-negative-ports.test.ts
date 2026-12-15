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

const approximate = THREE_TO_A3D_MAPPINGS.filter(row => row.mapping === "approximate");
it("retains the full set of approximate construct probes", () => {
  expect(new Set(approximate.map(row => row.construct)).size).toBe(96);
});

it.each(approximate)("preserves unverified usage and explains $construct", ({ construct, note }) => {
  const [name, ...path] = construct.split(".");
  const member = path.join(".");
  const use = !member ? `new THREE.${name}();`
    : member === "createButton" ? `THREE.${name}.createButton(renderer);`
    : construct === "LightShadow.radius" ? "const light = new THREE.DirectionalLight(); light.shadow.radius = 2;"
    : member === "shadow.normalBias" || member === "overrideMaterial"
      ? `const target = new THREE.${name}(); target.${member} = value;`
      : `const loader = new THREE.${name}(); loader.${member}(input);`;
  const source = 'import * as THREE from "three";\nconst v = new THREE.Vector3(1, 2, 3);\n' + use;
  const result = portThreeModule(source);
  expect(result.code).toBe(source);
  expect(result.rewrittenConstructs).toBe(0);
  expect(result.rows.some(row => row.mapping === "exact")).toBe(false);
  const diagnostics = result.rows.filter(row => row.construct === construct && row.line === 3);
  expect(diagnostics.some(row => row.mapping === "approximate" && row.note.includes(note))).toBe(true);
  expect(portThreeModule(result.code)).toEqual(result);
});
