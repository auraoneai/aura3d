/**
 * AUDIT row 40 NRRD cases: `scalarVolume(assets.scan)` on a 24^3 uint8 field (fixtures/formats/nrrd/, LPS space):
 * value 250 in a core of radius 0.3, 160 in a shell 0.55-0.65, 90 in a shell 0.85-0.95 (radius relative to the
 * half-extent), 0 elsewhere. The transfer maps 90 -> translucent blue, 160 -> translucent green, 250 -> opaque orange.
 *   nrrd-raymarch-gzip   gzip-encoded file, raymarched (composite) in front of an opaque box partly inside the volume
 *   nrrd-raymarch-raw    raw-encoded file, same scene (must match the gzip frame)
 *   nrrd-slice           gzip file, slice mode through the centre (axis z, position 0.5): concentric rings
 *   nrrd-mip             gzip file, maximum-intensity projection
 * The asset carries `metadata.sourcePath` under public/aura-assets/, as `aura3d assets add` writes it: the production
 * bridge requires that durable manifest provenance for scalar volumes.
 */
import { camera, createAuraApp, defineAuraAssets, material, primitives, scalarVolume, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/nrrd/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "nrrd-raymarch-gzip";
  const file: keyof typeof manifest = id === "nrrd-raymarch-raw" ? "shells-raw.nrrd" : "shells-gzip.nrrd";
  const scan = defineAuraAssets({ scan: {
    type: "scalar-volume", format: "nrrd", url: fixtureUrl(`nrrd/${file}`), sha256: manifest[file].sha256,
    metadata: { sourcePath: `public/aura-assets/${file}` }
  } }).scan;
  const transfer = [
    { value: 0, color: [0, 0, 0, 0] as [number, number, number, number] },
    { value: 80, color: [0, 0, 0, 0] as [number, number, number, number] },
    { value: 90, color: [0.15, 0.35, 1, 0.08] as [number, number, number, number] },
    { value: 160, color: [0.2, 1, 0.35, 0.25] as [number, number, number, number] },
    { value: 250, color: [1, 0.55, 0.1, 1] as [number, number, number, number] }
  ];
  const mode = id === "nrrd-slice" ? { type: "slice" as const, axis: "z" as const, position: 0.5 } : { type: "raymarch" as const };
  const app = createAuraApp(canvas, {
    scene: scene().background("#101014")
      .add(primitives.box({ name: "occluder", size: [0.5, 0.5, 0.5], position: [0.55, -0.55, 0.3],
        material: material.pbr({ color: "#d8d8d8", unlit: true }) }))
      .add(scalarVolume(scan, { name: "scan", scale: [1.6, 1.6, 1.6], domain: [0, 255], transfer, mode,
        sampleCount: 192, ...(id === "nrrd-mip" ? { program: { type: "mip" as const } } : {}) }))
      .camera(camera.perspective({ position: [0, 0, 3.2], target: [0, 0, 0], fov: 45 })),
    renderer: { backend, allowFallback: false },
    effects: false
  } as never);
  return {
    app,
    diag: () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return { file, mode: id, backend: d.backend, errors: d.errors, warnings: d.warnings };
    }
  };
};
