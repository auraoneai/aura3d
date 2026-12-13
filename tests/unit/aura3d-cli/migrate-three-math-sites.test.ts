import ts from "typescript";
import { describe, expect, it } from "vitest";
import { emitMigratedSource } from "../../../packages/aura3d-cli/src/migrate-three/emit";

// Review findings on the mutable @aura3d/math/three rows: Color/Euler/Vector3 are classes now, but Aura3D option
// fields (scene.background, light/fog colour, material colour, node specs) still take hex strings and tuples. The
// codemod must emit the primitive at option sites it can see, keep the class at standalone sites, and never nest
// block comments.

function syntaxErrors(code: string): string[] {
  const out = ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  return (out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

const emit = (source: string): string => emitMigratedSource(source).code;

describe("migrate three: Color/Euler/Vector3 option sites vs standalone sites", () => {
  it("sets a solid background through the scene builder, with no class import", () => {
    const code = emit(`import * as THREE from "three";\nconst s = new THREE.Scene();\ns.background = new THREE.Color(0x112233);\n`);
    expect(code).toContain(`s.background("#112233", { toneMapped: false })`);
    expect(code).not.toContain("new Color");
    expect(code).not.toContain("@aura3d/math/three");
    expect(syntaxErrors(code)).toEqual([]);
  });

  it("ports a background after a scene assignment but not on an unrelated receiver", () => {
    const { code, rows } = emitMigratedSource(`import * as THREE from "three";
let world;
function init() {
  world = new THREE.Scene();
  world.background = new THREE.Color("#abcdef");
  other.background = new THREE.Color(0x112233);
}
function frame() { renderer.render(world, camera); }`);
    expect(code).toContain('world.background("#abcdef", { toneMapped: false })');
    expect(code).toContain('other.background = "#112233"');
    expect(rows.filter(({ construct }) => construct === "Scene.background")).toMatchObject([{ line: 5, mapping: "approximate" }]);
  });

  it("fog and light colours built from THREE.Color emit hex strings", () => {
    const code = emit(`import * as THREE from "three";\nconst f = new THREE.Fog(new THREE.Color(0x87ceeb), 20, 120);\nconst p = new THREE.PointLight(new THREE.Color("#ff0000"), 1);\n`);
    expect(code).toContain(`effects.fog({ mode: "linear", color: "#87ceeb", near: 20, far: 120 })`);
    expect(code).toContain(`lights.point({ color: "#ff0000", intensity: 1 })`);
    expect(code).not.toContain("new Color");
    expect(code).not.toContain("@aura3d/math/three");
    expect(syntaxErrors(code)).toEqual([]);
  });

  it("preserves Three.js fog defaults when optional arguments are omitted", () => {
    const code = emit(`import { Fog, FogExp2 } from "three";\nconst linear = new Fog("#ffffff", undefined, 200);\nconst squared = new FogExp2("#ffffff");\n`);
    expect(code).toContain(`effects.fog({ mode: "linear", color: "#ffffff", near: 1, far: 200 })`);
    expect(code).toContain(`effects.fog({ mode: "exp2", color: "#ffffff", density: 0.00025 })`);
    expect(syntaxErrors(code)).toEqual([]);
  });

  it.each([
    ["Fog(0xaabbcc, 2, 20)", 'mode: "linear", color: "#aabbcc", near: 2, far: 20'],
    ["FogExp2(0xaabbcc, 0.02)", 'mode: "exp2", color: "#aabbcc", density: 0.02'],
  ])("adds a one-time %s assignment to the native scene builder", (ctor, spec) => {
    const source = `import * as THREE from "three";
let world;
function init() {
  world = new THREE.Scene();
  world.fog = new THREE.${ctor};
  other.fog = new THREE.${ctor};
}`;
    const code = emit(source);
    expect(code).toContain(`world.add(effects.fog({ ${spec} })`);
    expect(code).toContain(`other.fog = effects.fog({ ${spec} })`);
    expect(syntaxErrors(code)).toEqual([]);
    expect(emit(`${source}\nworld.fog.density = 0.04;`)).toContain("world.fog = effects.fog");
  });

  it("a non-literal colour argument converts through the class and imports it", () => {
    const code = emit(`import * as THREE from "three";\nconst p = new THREE.PointLight(new THREE.Color(r, g, b), 1);\n`);
    expect(code).toContain("lights.point({ color: `#${new Color(r, g, b).getHexString()}`, intensity: 1 })");
    expect(code).toMatch(/import \{ Color \} from "@aura3d\/math\/three"/);
    expect(syntaxErrors(code)).toEqual([]);
  });

  it("a Color nested in a material option does not nest block comments and the file parses", () => {
    const code = emit(`import * as THREE from "three";\nconst m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xff0000), roughness: 0.4, map: tex });\n`);
    expect(code).toContain(`color: "#ff0000"`);
    expect(syntaxErrors(code)).toEqual([]);
    // No block comment opens inside another one.
    for (const comment of code.matchAll(/\/\*([\s\S]*?)\*\//g)) expect(comment[1]).not.toContain("/*");
    expect(code).not.toMatch(/\*\/\s*\*\//);
  });

  it("a comment that embeds a class-emitting argument stays one balanced comment", () => {
    // Euler with a non-XYZ order emits a trailing comment; it is nested inside the generic `map args` comment of an unknown-shape consumer.
    const code = emit(`import * as THREE from "three";\nconst m = new THREE.MeshStandardMaterial({ emissive: new THREE.Color(1, 0, 0), aoMap: new THREE.Euler(0, 1, 0, "YXZ") });\n`);
    expect(syntaxErrors(code)).toEqual([]);
    for (const comment of code.matchAll(/\/\*([\s\S]*?)\*\//g)) expect(comment[1]).not.toContain("/*");
  });

  it("object-literal keys (position, rotation, color) get tuples and strings", () => {
    const code = emit(`import * as THREE from "three";\nconst spec = { position: new THREE.Vector3(1, 2, 3), rotation: new THREE.Euler(0, 1.5, 0, "XYZ"), color: new THREE.Color(0xabcdef) };\n`);
    expect(code).toContain("position: [1, 2, 3]");
    expect(code).toContain("rotation: [0, 1.5, 0]");
    expect(code).toContain(`color: "#abcdef"`);
    expect(syntaxErrors(code)).toEqual([]);
  });

  it("standalone sites keep the mutable classes (the exact claim: v.add(w) mutates)", () => {
    const code = emit(`import * as THREE from "three";\nconst c = new THREE.Color(0x334455);\nconst v = new THREE.Vector3(1, 2, 3);\nconst e = new THREE.Euler(0, 1, 0);\nc.setHex(0xffffff);\nv.add(v);\n`);
    expect(code).toContain("new Color(0x334455)");
    expect(code).toContain("new Vector3(1, 2, 3)");
    expect(code).toContain("new Euler(0, 1, 0)");
    expect(code).toMatch(/import \{ Color, Euler, Vector3 \} from "@aura3d\/math\/three"/);
    expect(syntaxErrors(code)).toEqual([]);
  });

  it("a variable named color is not mistaken for an option key", () => {
    const code = emit(`import * as THREE from "three";\nconst color = new THREE.Color(0x334455);\ncolor.offsetHSL(0.1, 0, 0);\n`);
    expect(code).toContain("const color = new Color(0x334455)");
  });

  it("keeps the mutable class when an option expression chains a Color method", () => {
    const code = emit(`import * as THREE from "three";
target.color = new THREE.Color() /* tint */ .setHSL(0.6, 1, 0.5);
`);
    expect(code).toMatch(/new Color\(\) (?:\/\*[^\n]*?\*\/ )?\/\* tint \*\/ \.setHSL/);
    expect(code).toMatch(/import \{ Color \} from "@aura3d\/math\/three"/);
    expect(syntaxErrors(code)).toEqual([]);
  });

  it("math classes still take class arguments: a Plane built from a Vector3 stays a class", () => {
    const code = emit(`import * as THREE from "three";\nconst p = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);\n`);
    expect(code).toMatch(/new Plane\(new Vector3\(0, 1, 0\)(?: \/\*[^*]*\*\/)?, 0\)/);
    expect(syntaxErrors(code)).toEqual([]);
  });
});
