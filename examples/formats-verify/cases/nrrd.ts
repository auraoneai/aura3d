/**
 * AUDIT row 40 NRRD cases: `scalarVolume(assets.scan)` on a 24^3 uint8 field (fixtures/formats/nrrd/, LPS space):
 * value 250 in a core of radius 0.3, 160 in a shell 0.55-0.65, 90 in a shell 0.85-0.95 (radius relative to the
 * half-extent), 0 elsewhere. The transfer maps 90 -> translucent blue, 160 -> translucent green, 250 -> opaque orange.
 *   nrrd-raymarch-gzip   gzip-encoded file, raymarched (composite) in front of an opaque box partly inside the volume
 *   nrrd-raymarch-raw    raw-encoded file, same scene (must match the gzip frame)
 *   nrrd-slice           gzip file, slice mode through the centre (data axis y, which faces the camera, position 0.5): concentric rings
 *   nrrd-mip             gzip file, maximum-intensity projection
 *   nrrd-multi           shells-multi.nhdr: the same field split over 4 gzip slab files (printf-range data file),
 *                        each fetched with its own SHA-256; must match nrrd-raymarch-gzip
 *   nrrd-int32           int32 samples (value*1000+17) converted to float32; transfer domain scaled to match
 *   nrrd-float64         float64 samples (value/250) converted to float32; transfer domain scaled to match
 *   nrrd-msaa            gzip file under a 4x MSAA post target (effects antiAlias "msaa"): depth resolved to one sample
 * The asset carries `metadata.sourcePath` under public/aura-assets/, as `aura3d assets add` writes it: the production
 * bridge requires that durable manifest provenance for scalar volumes.
 */
import { camera, createAuraApp, defineAuraAssets, material, primitives, scalarVolume, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/nrrd/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "nrrd-raymarch-gzip";
  const file: keyof typeof manifest = id === "nrrd-raymarch-raw" ? "shells-raw.nrrd" : id === "nrrd-multi" ? "shells-multi.nhdr"
    : id === "nrrd-int32" ? "shells-int32.nrrd" : id === "nrrd-float64" ? "shells-float64.nrrd" : "shells-gzip.nrrd";
  const slabs = ["shells-slab0.raw.gz", "shells-slab1.raw.gz", "shells-slab2.raw.gz", "shells-slab3.raw.gz"] as const;
  const scan = defineAuraAssets({ scan: {
    type: "scalar-volume", format: file.endsWith(".nhdr") ? "nhdr" : "nrrd", url: fixtureUrl(`nrrd/${file}`), sha256: manifest[file].sha256,
    ...(id === "nrrd-multi" ? { integrity: { version: 1, digest: manifest[file].sha256, requireDependencies: true,
      dependencies: Object.fromEntries(slabs.map((name) => [name, manifest[name].sha256])) } } : {}),
    metadata: { sourcePath: `public/aura-assets/${file}` }
  } as never }).scan;
  // Source units differ per variant: int32 = v*1000+17, float64 = v/250.
  const unit = (v: number) => id === "nrrd-int32" ? v * 1000 + 17 : id === "nrrd-float64" ? v / 250 : v;
  const transfer = [
    { value: unit(0), color: [0, 0, 0, 0] as [number, number, number, number] },
    { value: unit(80), color: [0, 0, 0, 0] as [number, number, number, number] },
    { value: unit(90), color: [0.15, 0.35, 1, 0.08] as [number, number, number, number] },
    { value: unit(160), color: [0.2, 1, 0.35, 0.25] as [number, number, number, number] },
    { value: unit(250), color: [1, 0.25, 0.02, 1] as [number, number, number, number] }
  ];
  const mode = id === "nrrd-slice" ? { type: "slice" as const, axis: "y" as const, position: 0.5 } : { type: "raymarch" as const };
  // The file's own space: 24 samples 1 unit apart from the origin, left-posterior-superior, so in Aura's right-up-back
  // axes the samples span x -23..0, y 0..23, z 0..23. Scale that to 1.6 m and centre it.
  const size = 1.6, unitScale = size / 23;
  const app = createAuraApp(canvas, {
    scene: scene().background("#101014")
      .add(primitives.box({ name: "occluder", size: [0.5, 0.5, 0.5], position: [0.55, -0.55, 0.3],
        material: material.pbr({ color: "#d8d8d8", unlit: true }) }))
      .add(scalarVolume(scan, { name: "scan", scale: [unitScale, unitScale, unitScale], position: [size / 2, -size / 2, -size / 2], domain: [unit(0), unit(255)], transfer, mode,
        // Light through the shells, so the core shows: at full density a few samples of a shell are already opaque.
        sampleCount: 192, ...(id === "nrrd-slice" || id === "nrrd-mip" ? {} : { density: 0.15 }), ...(id === "nrrd-mip" ? { program: { type: "mip" as const } } : {}) }))
      .camera(camera.perspective({ position: [0, 0, 3.2], target: [0, 0, 0], fov: 45 })),
    renderer: { backend, allowFallback: false },
    effects: id === "nrrd-msaa" ? { antiAlias: "msaa", ambientOcclusion: false, screenSpaceReflections: false, bloom: false, grade: false } : false
  } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return { file, mode: id, backend: d.backend, errors: d.errors, warnings: d.warnings };
    }
  };
};
