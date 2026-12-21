/**
 * Writes the AUDIT row 38 glTF fixtures (skinned KHR_texture_transform texCoord, skinned KHR_materials_unlit) to
 * fixtures/formats/gltf/ with a SHA-256 manifest. Documents come from the synthetic quad builder of the browser
 * extension spec (independently authored, no third-party content). Run: `npx tsx tools/formats-fixtures/gltf-row38.ts`.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { QUAD_UV_MIRRORED, texturedQuad } from "../../tests/browser/parity-loading-gltf-fixtures";

const out = fileURLToPath(new URL("../../fixtures/formats/gltf/", import.meta.url));
mkdirSync(out, { recursive: true });
const transform = (value: Record<string, unknown>) => ({ extensions: { KHR_texture_transform: value } });
const files: Record<string, Buffer> = {
  // Lit (black PBR + emissive quadrant map) skinned quad; the extension's texCoord 1 selects the mirrored set.
  "skinned-texcoord-lit.gltf": texturedQuad({ slot: "emissive", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED, skinned: true } }),
  // KHR_materials_unlit skinned quad; texCoord 1 through the extension.
  "skinned-texcoord-unlit.gltf": texturedQuad({ slot: "unlit", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED, skinned: true } }),
  // KHR_materials_unlit skinned quad sampling TEXCOORD_0 (no transform).
  "skinned-unlit.gltf": texturedQuad({ slot: "unlit", quad: { skinned: true } })
};
const manifest: Record<string, { sha256: string; bytes: number }> = {};
for (const [name, bytes] of Object.entries(files)) {
  writeFileSync(out + name, bytes);
  manifest[name] = { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.byteLength };
}
writeFileSync(out + "manifest.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(manifest);
