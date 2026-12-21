/**
 * AUDIT row 40 PVR cases: an admitted PVR v3 texture as `material.pbr({ texture })` on an unlit full-frame quad,
 * output tone mapping "none". Fixtures: fixtures/formats/pvr/ (tools/formats-fixtures/exr-pvr-nrrd.mjs).
 *   pvr-rgba8   8x8 sRGB RGBA8 with a 4x4 mip: quadrants TL (230,40,40) TR (40,200,60) BL (40,80,230) BR (240,220,40)
 *   pvr-unorm16 4x4 linear UNORM16: R = x/3, G = y/3, B = 0.25 (converted to RGBA32F, nearest filtering)
 *   pvr-bc1     8x8 BC1: quadrants TL red, TR green, BL blue, BR white (GPU BC1 when available, else CPU RGBA8 decode)
 */
import { camera, createAuraApp, defineAuraAssets, material, primitives, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/pvr/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

const FILES: Record<string, keyof typeof manifest> = {
  "pvr-rgba8": "quadrants-rgba8-srgb.pvr",
  "pvr-unorm16": "ramp-unorm16-linear.pvr",
  "pvr-bc1": "quadrants-bc1.pvr"
};

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "pvr-rgba8";
  const file = FILES[id] ?? FILES["pvr-rgba8"]!;
  const map = defineAuraAssets({ map: { type: "texture", format: "pvr", url: fixtureUrl(`pvr/${file}`), sha256: manifest[file].sha256 } }).map;
  const app = createAuraApp(canvas, {
    scene: scene().background("#000000")
      .add(primitives.plane({ name: "pvr-plane", size: [1, 1], rotation: [Math.PI / 2, 0, 0],
        material: material.pbr({ texture: map, unlit: true, color: "#ffffff" }) }))
      .camera(camera.perspective({ position: [0, 0, 1.3], target: [0, 0, 0], fov: 45 })),
    renderer: { backend, allowFallback: false },
    output: { toneMapping: "none", dither: false },
    effects: false
  } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return {
        file, backend: d.backend,
        textured: d.renderer?.runtime?.texturedMaterials?.find((entry: { nodeName: string }) => entry.nodeName === "pvr-plane"),
        errors: d.errors, warnings: d.warnings
      };
    }
  };
};
