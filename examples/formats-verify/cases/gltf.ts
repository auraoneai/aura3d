/**
 * AUDIT row 38 cases: skinned glTF quads whose joint sits 0.5 units right of the bind pose, so a quad that really
 * skins is drawn shifted right. The texture is the 16x16 quadrant image (top-left red, top-right green,
 * bottom-left blue, bottom-right yellow); TEXCOORD_1 mirrors TEXCOORD_0 left to right.
 *   gltf-skinned-texcoord-lit    emissive map, KHR_texture_transform { texCoord: 1 } on a skinned lit mesh
 *   gltf-skinned-texcoord-unlit  KHR_materials_unlit base colour, extension texCoord 1, skinned
 *   gltf-skinned-unlit           KHR_materials_unlit base colour on TEXCOORD_0, skinned
 *   gltf-uv8                     eight unlit quads (4 x 2 grid, top row sets 0..3, bottom row 4..7); quad n samples a
 *                                2 x 2 black/white checker on TEXCOORD_n = UV * (n + 1) with its own tint, so it shows
 *                                2(n + 1) cells per side (2, 4, ... 16). Sets 4..7 ride in the .zw half of sets 0..3.
 */
import { camera, createAuraApp, defineAuraAssets, model, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/gltf/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

const FILES: Record<string, keyof typeof manifest> = {
  "gltf-skinned-texcoord-lit": "skinned-texcoord-lit.gltf",
  "gltf-skinned-texcoord-unlit": "skinned-texcoord-unlit.gltf",
  "gltf-skinned-unlit": "skinned-unlit.gltf",
  "gltf-uv8": "uv8.gltf"
};

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "gltf-skinned-texcoord-unlit";
  const file = FILES[id] ?? FILES["gltf-skinned-texcoord-unlit"]!;
  const assets = defineAuraAssets({ quad: { type: "model", format: "gltf", url: fixtureUrl(`gltf/${file}`), sha256: manifest[file].sha256 } });
  const app = createAuraApp(canvas, {
    scene: scene().background("#000000")
      .camera(camera.perspective({ position: [0, 0, id === "gltf-uv8" ? 5.2 : 4], target: [0, 0, 0], fov: 45 }))
      .add(model(assets.quad, { name: "subject", scaleMode: "world" })),
    renderer: { backend, allowFallback: false },
    output: { toneMapping: "none", dither: false }
  } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, unknown> }).diagnostics();
      return { file, backend: d.backend, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls };
    }
  };
};
