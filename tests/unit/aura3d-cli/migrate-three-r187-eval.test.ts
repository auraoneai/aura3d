import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";
import { emitMigratedSource } from "../../../packages/aura3d-cli/src/migrate-three/emit";

describe("r187 migration evaluation regressions", () => {
  it("uses unshadowed factory bindings in the cube example's scene, camera and material declarations", () => {
    const { code } = emitMigratedSource(`
import * as THREE from "three";
let camera, scene;
let a3d_camera;
function init() {
  camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
  scene = new THREE.Scene();
  const material = new THREE.MeshBasicMaterial({ color: 0xff0000 });
  return material;
}
`);
    expect(code).toContain('import { camera as a3d_camera2, material as a3d_material, scene as a3d_scene }');
    expect(code).toContain("camera = a3d_camera2.perspective(");
    expect(code).toContain("scene = a3d_scene()");
    expect(code).toContain("const material = a3d_material.pbr(");
    expect(() => transformSync(code, { loader: "js" })).not.toThrow();
  });

  it("keeps Mesh as a composition task and safely migrates its nested geometry", () => {
    const { code } = emitMigratedSource(`
const mesh = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshBasicMaterial({ map: texture }));
`);
    expect(code).toContain("new THREE.Mesh(primitives.plane(");
    expect(code).toContain("emit the matching primitives.* or model() node");
    expect(code).not.toContain("primitives()");
    expect(() => transformSync(code, { loader: "js" })).not.toThrow();
  });

  it("does not rewrite nested constructor text inside generated guidance", () => {
    const { code } = emitMigratedSource(`
const lod = new THREE.LOD(new THREE.PlaneGeometry(8, 8));
const plane = new THREE.PlaneGeometry(8, 8);
`);
    expect(code).toContain("map args (new THREE.PlaneGeometry(8, 8))");
    expect(code).toContain("const plane = primitives.plane(");
    expect(() => transformSync(code, { loader: "js" })).not.toThrow();
  });

  it("reports renderer calls without deleting awaited, chained, nested or unrelated calls", () => {
    const { code, rows } = emitMigratedSource(`
objects.normal.renderer = new THREE.WebGLRenderer();
const renderer = new THREE.WebGPURenderer();
await renderer.render(scene, camera);
objects.normal.renderer.setSize(width, height);
renderer.setClearColor(getColor().getHex(), 1);
renderer.setAnimationLoop(animate);
composer.render();
`);
    expect(code).toContain("await renderer.render(scene, camera);");
    expect(code).toContain("objects.normal.renderer.setSize(width, height);");
    expect(code).toContain("renderer.setClearColor(getColor().getHex(), 1);");
    expect(code).toContain("renderer.setAnimationLoop(animate);");
    expect(code).toContain("composer.render();");
    expect(code).not.toContain("createAuraApp({ resize: true })");
    expect(rows.map(({ construct }) => construct)).toEqual([
      "WebGLRenderer", "WebGPURenderer", "renderer.render(scene, camera)",
      "objects.normal.renderer.setSize(width, height)", "renderer.setClearColor(getColor().getHex(), 1)",
      "renderer.setAnimationLoop(animate)",
    ]);
    expect(() => transformSync(code, { loader: "js", format: "esm" })).not.toThrow();
  });

  it("does not emit a bogus root export for the glTF add-on import", () => {
    const { code, rows } = emitMigratedSource(`
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const gltf = await new GLTFLoader().loadAsync("./model.glb");
`);
    expect(code).toContain("use model(assets.<typedKey>)");
    expect(code).not.toContain('from "@aura3d/engine"');
    expect(rows[0]).toMatchObject({ mapping: "approximate" });
  });
});
