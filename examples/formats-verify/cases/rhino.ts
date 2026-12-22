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
 *   rhino-lights     lights-v8.3dm with `embeddedLights: true`: a 6 x 6 m grey floor lit only by the file's lights
 *                    (scene ambient 0.05, no scene sun): warm point bulb low over the far-left quarter, a 30 degree
 *                    blue-white spot pool at Rhino (1.5, -1), a dim directional sun and a 2 x 1 m rectangular panel
 *                    at 2 m over the near-left corner drawn as a rect area light.
 *   rhino-textures   embedded-texture-v8.3dm: a 2 x 2 m tile with an embedded magenta/white checker (diffuse and
 *                    bump) and an embedded opacity ramp, opaque on the left fading to 0 on the right, over yellow.
 *   rhino-relative   relative-texture-v8.3dm: the same tile whose checker is the relative file checker.png.
 *   rhino-annotations annotations-v8.3dm in 0.5 m Noto Sans outline text: "AURA 3D" / "Rhino 8: (ok)" at Rhino (0, 2); a 4 m
 *                    linear dimension; a 90 degree angular dimension at (6, 0); radius R1.2 at (0, -4) and
 *                    diameter at (5, -4); an X ordinate at (0, -8); a centre mark at (5, -8); a "NOTE" leader at
 *                    (9, -8); a "DOT" text dot at (9, 2).
 */
import { camera, createAuraApp, defineAuraAssets, lights, material, model, primitives, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/3dm/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";
import { modelDiag } from "./vox";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "";
  const extrusion = id === "rhino-extrusion", nurbs = id === "rhino-nurbs";
  const special: Record<string, { file: string; eye: [number, number, number]; target: [number, number, number]; fileLightsOnly?: boolean; backdrop?: boolean }> = {
    "rhino-lights": { file: "lights-v8.3dm", eye: [0, 7, 7], target: [0, 0, 0], fileLightsOnly: true },
    "rhino-textures": { file: "embedded-texture-v8.3dm", eye: [1, 3.2, 1.2], target: [1, 0, -1], backdrop: true },
    "rhino-relative": { file: "relative-texture-v8.3dm", eye: [1, 3.2, 1.2], target: [1, 0, -1], backdrop: true },
    "rhino-annotations": { file: "annotations-v8.3dm", eye: [4.5, 17, 3.5], target: [4.5, 0, 3] }
  };
  const extra = special[id];
  const version = /v([5-8])$/.exec(q.get("case") ?? "")?.[1] ?? "8";
  const file = (extra?.file ?? (extrusion ? "extrusion-v8.3dm" : nurbs ? "nurbs-v8.3dm" : `scene-v${version}.3dm`)) as keyof typeof manifest;
  const assets = defineAuraAssets({ rhino: { type: "model", format: "3dm", url: fixtureUrl(`3dm/${file}`), sha256: manifest[file].sha256,
    ...(id === "rhino-relative" ? { integrity: { version: 1, digest: `sha256-${manifest[file].sha256}`, requireDependencies: true, dependencies: { "checker.png": `sha256-${manifest["checker.png"].sha256}` } } } : {}) } } as never) as { rhino: Parameters<typeof model>[0] };
  let root = scene().background("#14181f")
    .add(lights.ambient({ intensity: extra?.fileLightsOnly ? 0.05 : 0.8 }))
    .camera(camera.perspective(extra ? { position: extra.eye, target: extra.target, fov: 45 } : extrusion ? { position: [4, 4, 5], target: [0.5, 1.5, -1], fov: 45 }
      : nurbs ? { position: [0, 7, 9], target: [0, 0.6, 0], fov: 50 } : { position: [0, 2.2, 2.6], target: [0, 0.1, 0], fov: 50 }))
    .add(model(assets.rhino, { name: "rhino", scaleMode: "world", ...(extra?.fileLightsOnly ? { embeddedLights: true } : {}) }).runtime({ id: "rhino" }));
  if (!extra?.fileLightsOnly) root = root.add(lights.sun({ elevationDeg: 55, azimuthDeg: 20, intensity: 2.2 }));
  // Yellow backdrop under the textured tile (Rhino z 0 -> y 0), so the opacity ramp shows through.
  if (extra?.backdrop) root = root.add(primitives.plane({ name: "backdrop", size: [4, 4], position: [1, -0.01, -1], material: material.pbr({ color: "#f2d21e", unlit: true }) }));
  const app = createAuraApp(canvas, {
    scene: root,
    renderer: { backend, allowFallback: false },
    // The file's lights are bright (a panel 2 m over the floor); expose for them so their pools do not clip.
    ...(extra?.fileLightsOnly ? { output: { exposure: 0.3 } } : {})
  } as never);
  return { app, diag: () => modelDiag(app, file, "rhino") };
};
