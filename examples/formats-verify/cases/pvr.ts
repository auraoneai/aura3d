/**
 * AUDIT row 40 PVR cases: an admitted PVR v3 texture on an unlit full-frame quad, output tone mapping "none".
 * Fixtures: fixtures/formats/pvr/ (tools/formats-fixtures/exr-pvr-nrrd.mjs).
 *   pvr-rgba8          8x8 sRGB RGBA8 with a 4x4 mip: quadrants TL (230,40,40) TR (40,200,60) BL (40,80,230) BR (240,220,40)
 *   pvr-unorm16        4x4 linear UNORM16: R = x/3, G = y/3, B = 0.25 (converted to RGBA32F, nearest filtering)
 *   pvr-bc1            8x8 BC1: quadrants TL red, TR green, BL blue, BR white
 *   pvr-etc1 / -etc2   8x8 ETC1 / ETC2 RGB8 blocks from Android etc1tool, same quadrants as pvr-rgba8 (+-12)
 *   pvr-pvrtc4         8x8 PVRTC1 4bpp RGB, uniform (255, 132, 33)
 *   pvr-premultiplied  premultiplied sRGB: left half (230,40,40) at alpha 0.5 over the blue backdrop, right half opaque green
 *   pvr-orientation    rows stored bottom first with a y-up orientation block: must look exactly like pvr-rgba8
 *   pvr-cube           six solid-colour 4x4 faces as a cube texture (diag: dimension "cube", face colours; drawn as swatches)
 *   pvr-array          three solid-colour layers as a 2d-array texture (diag; drawn as swatches)
 * `&native=1` (etc1/etc2/pvrtc4) loads through texture.loadNativeAsset with the device's probed compressed formats,
 * so the blocks upload natively where supported and the CPU-decoded fallback is used elsewhere; the default path is
 * the material route (CPU decode).
 */
import { camera, createAuraApp, defineAuraAssets, material, primitives, scene, texture } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/pvr/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

const FILES: Record<string, keyof typeof manifest> = {
  "pvr-rgba8": "quadrants-rgba8-srgb.pvr",
  "pvr-unorm16": "ramp-unorm16-linear.pvr",
  "pvr-bc1": "quadrants-bc1.pvr",
  "pvr-etc1": "quadrants-etc1.pvr",
  "pvr-etc2": "quadrants-etc2.pvr",
  "pvr-pvrtc4": "solid-pvrtc4.pvr",
  "pvr-premultiplied": "premultiplied-srgb.pvr",
  "pvr-orientation": "orientation-flip-y.pvr",
  "pvr-cube": "cube-faces.pvr",
  "pvr-array": "array-3-layers.pvr"
};

/** Compressed formats this backend can sample, probed without touching the app's own context. */
async function probeCompressed(backend: "webgl2" | "webgpu"): Promise<{ s3tc: boolean; s3tcSrgb: boolean; etc2: boolean; pvrtc: boolean }> {
  if (backend === "webgpu") {
    const adapter = await (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: ReadonlySet<string> } | null> } }).gpu?.requestAdapter();
    const has = (name: string) => adapter?.features.has(name) === true;
    return { s3tc: has("texture-compression-bc"), s3tcSrgb: has("texture-compression-bc"), etc2: has("texture-compression-etc2"), pvrtc: false };
  }
  const gl = document.createElement("canvas").getContext("webgl2");
  const ext = (name: string) => gl?.getExtension(name) != null;
  const out = { s3tc: ext("WEBGL_compressed_texture_s3tc"), s3tcSrgb: ext("WEBGL_compressed_texture_s3tc_srgb"), etc2: ext("WEBGL_compressed_texture_etc"), pvrtc: ext("WEBGL_compressed_texture_pvrtc") };
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return out;
}

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "pvr-rgba8";
  const file = FILES[id] ?? FILES["pvr-rgba8"]!;
  const map = defineAuraAssets({ map: { type: "texture", format: "pvr", url: fixtureUrl(`pvr/${file}`), sha256: manifest[file].sha256 } }).map;
  const native = q.get("native") === "1" || id === "pvr-cube" || id === "pvr-array";
  const capabilities = native ? await probeCompressed(backend) : undefined;
  const handle = native ? await texture.loadNativeAsset(map, { compressedTextureCapabilities: capabilities }) : undefined;
  const surface = id === "pvr-cube" || id === "pvr-array" ? undefined : handle ?? map;
  let s = scene().background(id === "pvr-premultiplied" ? "#0000ff" : "#000000");
  if (surface) s = s.add(primitives.plane({ name: "pvr-plane", size: [1, 1], rotation: [Math.PI / 2, 0, 0],
    material: material.pbr({ texture: surface as never, unlit: true, color: "#ffffff", ...(id === "pvr-premultiplied" ? { transparent: true } : {}) }) }));
  const tex = handle?.texture as unknown as { format: string; dimension: string; layers: number; fallbackMipLevels: readonly unknown[];
    cubeFaces: readonly { face: string; mipLevels: readonly { data: Uint8Array }[] }[]; mipLevels: readonly { data: Uint8Array }[] } | undefined;
  const faces = tex?.dimension === "cube" ? tex.cubeFaces.map((f) => [f.face, ...Array.from(f.mipLevels[0]!.data.subarray(0, 3))] as [string, number, number, number]) : undefined;
  const layerColors = tex?.dimension === "2d-array" ? [0, 1, 2].map((l) => Array.from(tex.mipLevels[0]!.data.subarray(l * 64, l * 64 + 3))) : undefined;
  // Cube faces and array layers are drawn as a row of swatches in the colours read from the file.
  const swatches = faces?.map((f) => f.slice(1) as number[]) ?? layerColors ?? [];
  swatches.forEach((rgb, i) => {
    const hex = `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    s = s.add(primitives.plane({ name: `swatch-${i}`, size: [0.18, 0.4], position: [(i - (swatches.length - 1) / 2) * 0.2, 0, 0], rotation: [Math.PI / 2, 0, 0], material: material.pbr({ color: hex, unlit: true }) }));
  });
  const app = createAuraApp(canvas, {
    scene: s.camera(camera.perspective({ position: [0, 0, 1.3], target: [0, 0, 0], fov: 45 })),
    renderer: { backend, allowFallback: false },
    output: { toneMapping: "none", dither: false },
    effects: false
  } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return {
        file, backend: d.backend, native, capabilities,
        texture: tex && {
          format: tex.format, dimension: tex.dimension, layers: tex.layers, hasFallback: tex.fallbackMipLevels.length > 0,
          ...(faces ? { faces } : {}), ...(layerColors ? { layerColors } : {})
        },
        handleDiagnostics: (handle as unknown as { diagnostics?: readonly string[] } | undefined)?.diagnostics,
        textured: d.renderer?.runtime?.texturedMaterials?.find((entry: { nodeName: string }) => entry.nodeName === "pvr-plane"),
        errors: d.errors, warnings: d.warnings
      };
    }
  };
};
