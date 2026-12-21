/**
 * Writes fixtures/formats/gltf/uv8.gltf and merges its entry into the SHA-256 manifest. Eight quads in a 4 x 2 grid
 * share one vertex layout with eight UV sets: TEXCOORD_n is the quad UV scaled by n + 1. Quad n has an unlit
 * material whose base colour texture (a 2 x 2 black/white checker, nearest, repeat) samples TEXCOORD_n and is tinted
 * by its own colour, so quad n shows 2(n + 1) checker cells per side. A renderer that drops sets past TEXCOORD_3 to
 * TEXCOORD_0 shows 2 cells on quads 4..7. Synthetic, no third-party content.
 * Run: `npx tsx tools/formats-fixtures/gltf-uv8.ts`.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GltfBuilder, encodePng, type Rgba } from "../../tests/browser/parity-loading-gltf-fixtures";

export const UV8_TINTS: readonly Rgba[] = [
  [255, 64, 64, 255], [255, 160, 32, 255], [240, 240, 48, 255], [64, 220, 64, 255],
  [48, 200, 240, 255], [64, 96, 255, 255], [176, 80, 255, 255], [255, 96, 200, 255]
];

export function uv8Document(): Buffer {
  const builder = new GltfBuilder();
  const h = 0.45;
  const position = builder.accessor(new Float32Array([-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0]), "VEC3", { minMax: true });
  const normal = builder.accessor(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), "VEC3");
  const indices = builder.accessor(new Uint16Array([0, 1, 2, 0, 2, 3]), "SCALAR");
  const attributes: Record<string, number> = { POSITION: position, NORMAL: normal };
  for (let n = 0; n < 8; n += 1) {
    attributes[`TEXCOORD_${n}`] = builder.accessor(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0].map((v) => v * (n + 1))), "VEC2");
  }
  const white: Rgba = [255, 255, 255, 255], black: Rgba = [0, 0, 0, 255];
  builder.image(encodePng(2, 2, [white, black, black, white]), "image/png");
  const sets = [0, 1, 2, 3, 4, 5, 6, 7];
  return builder.build({
    extensionsUsed: ["KHR_materials_unlit"],
    scenes: [{ nodes: sets }],
    nodes: sets.map((n) => ({ name: `Set${n}`, mesh: n, translation: [((n % 4) - 1.5) * 1.0, n < 4 ? 0.5 : -0.5, 0] })),
    meshes: sets.map((n) => ({ name: `QuadSet${n}`, primitives: [{ attributes, indices, material: n }] })),
    materials: sets.map((n) => ({
      name: `UvSet${n}`,
      pbrMetallicRoughness: { baseColorFactor: UV8_TINTS[n]!.map((c, i) => (i === 3 ? 1 : c / 255)), baseColorTexture: { index: 0, texCoord: n } },
      extensions: { KHR_materials_unlit: {} }
    })),
    samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 }],
    textures: [{ source: 0, sampler: 0 }]
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = fileURLToPath(new URL("../../fixtures/formats/gltf/", import.meta.url));
  mkdirSync(out, { recursive: true });
  const bytes = uv8Document();
  writeFileSync(out + "uv8.gltf", bytes);
  const manifest = JSON.parse(readFileSync(out + "manifest.json", "utf8")) as Record<string, { sha256: string; bytes: number }>;
  manifest["uv8.gltf"] = { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength };
  writeFileSync(out + "manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  console.log(manifest["uv8.gltf"]);
}
