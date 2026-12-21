/**
 * AUDIT row 40 Rhino 3DM cases: fixtures/formats/3dm/scene-v{5,6,7,8}.3dm (written by the rhino3dm openNURBS writer)
 * through `model(assets.x)` and the built-in 3DM reader (no WebAssembly). Millimetres -> metres, +Z up -> +Y up.
 *   rhino-v8 (default), rhino-v7, rhino-v6, rhino-v5, 3dm-v8...: the same scene saved as each archive version.
 * Scene, viewed from above-front:
 *   ColorGrid  1 x 1 m flat grid on the ground (y 0) at x -0.5..0.5, z -0.5..0.5 with vertex colours: red rises
 *              to +X, green rises toward -Z (Rhino +Y), constant blue 64 (corner +X/-Z is yellow-ish (255,255,64))
 *   Pyramid    orange (255,128,0) 0.5 m base, 0.4 m tall, centred x 1.2
 *   BrepBox    blue (40,90,255) 0.4 m box at x -1.5..-1.1 drawn from the Brep faces' cached render meshes
 *   Rail       a 1 m line curve in front of the grid, drawn as a line primitive
 *   rhino-extrusion  extrusion-v8.3dm: a 1 x 2 x 3 m grey box (x 0..1, Rhino y 0..2, z 0..3) drawn from the
 *                    ON_Extrusion's mesh cache.
 *   rhino-nurbs      nurbs-v8.3dm, saved WITHOUT render meshes so every surface is tessellated by Aura3D:
 *                    unit sphere centred at Rhino (0, 0, 1); r 0.5 m capped cylinder 2 m tall at x 3; 2 x 2 m
 *                    trimmed square at x -4..-2 on the ground; r 0.4 m capped rod 1 m tall at Rhino y -3; a white
 *                    8 m line and a half-circle arc of radius 1 at Rhino y 3 drawn as lines.
 */
import { camera, createAuraApp, defineAuraAssets, lights, model, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/3dm/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";
import { modelDiag } from "./vox";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const extrusion = q.get("case") === "rhino-extrusion", nurbs = q.get("case") === "rhino-nurbs";
  const version = /v([5-8])$/.exec(q.get("case") ?? "")?.[1] ?? "8";
  const file = (extrusion ? "extrusion-v8.3dm" : nurbs ? "nurbs-v8.3dm" : `scene-v${version}.3dm`) as keyof typeof manifest;
  const assets = defineAuraAssets({ rhino: { type: "model", format: "3dm", url: fixtureUrl(`3dm/${file}`), sha256: manifest[file].sha256 } });
  const app = createAuraApp(canvas, {
    scene: scene().background("#14181f")
      .add(lights.ambient({ intensity: 0.8 }))
      .add(lights.sun({ elevationDeg: 55, azimuthDeg: 20, intensity: 2.2 }))
      .camera(camera.perspective(extrusion ? { position: [4, 4, 5], target: [0.5, 1.5, -1], fov: 45 }
        : nurbs ? { position: [0, 7, 9], target: [0, 0.6, 0], fov: 50 } : { position: [0, 2.2, 2.6], target: [0, 0.1, 0], fov: 50 }))
      .add(model(assets.rhino, { name: "rhino" }).runtime({ id: "rhino" })),
    renderer: { backend, allowFallback: false }
  } as never);
  return { app, diag: () => modelDiag(app, file, "rhino") };
};
