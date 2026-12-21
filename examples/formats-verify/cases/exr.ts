/**
 * AUDIT row 40 EXR cases. Fixtures: fixtures/formats/exr/ (independently encoded by
 * tools/formats-fixtures/exr-pvr-nrrd.mjs). Every pattern file is 64x32 linear RGB: the top half is an 8-step grey
 * wedge 2^-4, 2^-3 ... 2^3 (left to right), the bottom half a ramp with R = 16x/63, G = 0.25, B = 16(1 - x/63).
 *   exr-texture-<codec>   the fixture as an unlit material texture on a full-frame plane, output tone mapping "none",
 *                         `&exp=<n>` sets output exposure (default 1). <codec>: none|rle|zips|zip|piz|pxr24 (half),
 *                         piz-float, pxr24-float, zip-float-rgba, odd-piz (61x37 mixed half/float/uint, offset window).
 *   exr-hdri              the PIZ fixture as environments.hdri({ texture }) background + IBL on a grey sphere, ACES.
 *   exr-hdri-part         parts-warm-cool.exr with environments.hdri({ texture, exr: { part: 1 } }): cool (0.5,1,4) sky;
 *                         `&part=0` selects warm (4,2,1); `&layer=sky` (with part 1) selects the (8,8,8) grey layer.
 *   exr-hdri-level        mip-levels-grey.exr with exr: { level: { x: n, y: n } } (`&level=n`, default 2): constant
 *                         grey 2^n, so the background brightens one stop per level.
 *   exr-texture-no-offsets  pattern-zip-half with a zeroed chunk offset table (rebuilt by walking the chunks).
 *   exr-texture-ht256 / -ht32 / -ht256-tiled / -ht256-float
 *                         OpenEXR 3.4.6-written HTJ2K256 / HTJ2K32 files from fixtures/formats/exr-htj2k/ (64x48: the
 *                         wedge/ramp pattern plus a sin(1.7x + 0.9y) ripple); `-ref` suffix shows the reference
 *                         library's uncompressed decode of the same file, which must render identically.
 */
import { camera, createAuraApp, defineAuraAssets, environments, material, primitives, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/exr/manifest.json";
import htManifest from "../../../fixtures/formats/exr-htj2k/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

type ExrFile = keyof typeof manifest;
const TEXTURE_FILES: Record<string, ExrFile> = {
  none: "pattern-none-half.exr", rle: "pattern-rle-half.exr", zips: "pattern-zips-half.exr", zip: "pattern-zip-half.exr",
  piz: "pattern-piz-half.exr", pxr24: "pattern-pxr24-half.exr", "piz-float": "pattern-piz-float.exr",
  "pxr24-float": "pattern-pxr24-float.exr", "zip-float-rgba": "pattern-zip-float-rgba.exr", "odd-piz": "odd-mixed-piz.exr",
  "no-offsets": "pattern-zip-half-no-offsets.exr"
};

type HtFile = keyof typeof htManifest;
const HT_FILES: Record<string, HtFile> = {
  ht256: "ht256-rgb-half.exr", ht32: "ht32-rgb-half.exr", "ht256-tiled": "ht256-rgb-half-tiled.exr", "ht256-float": "ht256-rgba-float.exr",
  "ht256-ref": "ht256-rgb-half.ref.exr", "ht32-ref": "ht32-rgb-half.ref.exr", "ht256-tiled-ref": "ht256-rgb-half-tiled.ref.exr", "ht256-float-ref": "ht256-rgba-float.ref.exr"
};

function exrAsset(file: ExrFile | HtFile) {
  const ht = file in htManifest;
  const sha256 = ht ? htManifest[file as HtFile].sha256 : manifest[file as ExrFile].sha256;
  return defineAuraAssets({ map: { type: "texture", format: "exr", url: fixtureUrl(`${ht ? "exr-htj2k" : "exr"}/${file}`), sha256 } }).map;
}

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "exr-texture-piz";
  const exposure = Number(q.get("exp") ?? "1");
  if (id === "exr-hdri" || id === "exr-hdri-part" || id === "exr-hdri-level") {
    const file: ExrFile = id === "exr-hdri-part" ? "parts-warm-cool.exr" : id === "exr-hdri-level" ? "mip-levels-grey.exr" : "pattern-piz-half.exr";
    const sky = exrAsset(file);
    const level = Number(q.get("level") ?? "2");
    const exr = id === "exr-hdri-part"
      ? { part: Number(q.get("part") ?? "1"), ...(q.get("layer") ? { layer: q.get("layer")! } : {}) }
      : id === "exr-hdri-level" ? { level: { x: level, y: level } } : undefined;
    const app = createAuraApp(canvas, {
      scene: scene()
        .add(environments.hdri({ texture: sky, intensity: 1, background: true, ...(exr ? { exr } : {}) }))
        .add(primitives.sphere({ name: "probe-ball", size: [1.6, 1.6, 1.6], material: material.pbr({ color: "#bfbfbf", roughness: 0.35, metalness: 0 }) }))
        .camera(camera.perspective({ position: [0, 0, 3], target: [0, 0, 0], fov: 60 })),
      renderer: { backend, allowFallback: false },
      output: { exposure }
    } as never);
    return {
      app,
      diag: () => {
        const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
        return { file, exr, backend: d.backend, environment: d.renderer?.environment ?? d.environment, errors: d.errors, warnings: d.warnings };
      }
    };
  }
  const key = id.replace(/^exr-texture-/, "");
  const file: ExrFile | HtFile = HT_FILES[key] ?? TEXTURE_FILES[key] ?? TEXTURE_FILES.piz!;
  const map = exrAsset(file);
  // Plane faces +Y; rotate it to face the camera and fill a 2:1 frame (the fixture is 64x32).
  const app = createAuraApp(canvas, {
    scene: scene().background("#000000")
      .add(primitives.plane({ name: "exr-plane", size: [2, 1], rotation: [Math.PI / 2, 0, 0],
        material: material.pbr({ texture: map, unlit: true, color: "#ffffff" }) }))
      .camera(camera.perspective({ position: [0, 0, 1.2], target: [0, 0, 0], fov: 45 })),
    renderer: { backend, allowFallback: false },
    output: { toneMapping: "none", exposure, dither: false },
    effects: false
  } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return {
        file, exposure, backend: d.backend,
        textured: d.renderer?.runtime?.texturedMaterials?.find((entry: { nodeName: string }) => entry.nodeName === "exr-plane"),
        errors: d.errors, warnings: d.warnings
      };
    }
  };
};
