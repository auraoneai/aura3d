/**
 * AUDIT row 40 OBJ vertex-colour case: fixtures/formats/obj/colour-quad.obj (`v x y z r g b`) through
 * `model(assets.x)` and the built-in OBJ format. A 2 x 2 m quad facing +Z made of four triangles meeting at a white
 * centre; corners bottom-left red, bottom-right green, top-right blue, top-left yellow. Lit head-on by ambient light
 * and a sun behind the camera with tone mapping "none", so each region keeps its vertex-colour hue.
 *   obj-alpha  folded-alpha.obj + checker.mtl + checker.png: a 2 x 1 m strip folded 60 deg along its centre line
 *              (smoothing group 1), magenta/white map_Kd checker, vertex alpha fading from 1 (left) to 0.25 (right)
 *              over a yellow backdrop quad.
 */
import { camera, createAuraApp, defineAuraAssets, lights, material, model, primitives, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/obj/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";
import { modelDiag } from "./vox";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const alpha = q.get("case") === "obj-alpha";
  const FILE = (alpha ? "folded-alpha.obj" : "colour-quad.obj") as keyof typeof manifest;
  const assets = defineAuraAssets({ quad: { type: "model", format: "obj", url: fixtureUrl(`obj/${FILE}`), sha256: manifest[FILE].sha256,
    // The strip's material library and its texture are separate files, so their digests are declared with the model.
    ...(alpha ? { integrity: { version: 1, digest: `sha256-${manifest[FILE].sha256}`, requireDependencies: true, dependencies: { "checker.mtl": `sha256-${manifest["checker.mtl"].sha256}`, "checker.png": `sha256-${manifest["checker.png"].sha256}` } } } : {}) } } as never) as { quad: Parameters<typeof model>[0] };
  const app = createAuraApp(canvas, {
    scene: scene().background("#000000")
      .add(lights.ambient({ intensity: 0.5 }))
      .add(lights.directional({ position: [0, 0, 5], target: [0, 0, 0], intensity: 2 }))
      .camera(camera.perspective({ position: [0, 0, 3.2], target: [0, 0, 0], fov: 45 }))
      .add(model(assets.quad, { name: "quad", scaleMode: "world", ...(alpha ? { position: [0, -0.5, 0] as [number, number, number] } : {}) }).runtime({ id: "quad" }))
      // Yellow backdrop behind the translucent strip (obj-alpha); pushed out of view for the opaque quad case.
      .add(primitives.plane({ name: "backdrop", size: [4, 3], position: [0, 0, alpha ? -1.5 : 50], rotation: [Math.PI / 2, 0, 0], material: material.pbr({ color: "#f2d21e", unlit: true }) })),
    renderer: { backend, allowFallback: false },
    output: { toneMapping: "none", dither: false },
    effects: false
  } as never);
  return { app, diag: () => modelDiag(app, FILE, "quad") };
};
