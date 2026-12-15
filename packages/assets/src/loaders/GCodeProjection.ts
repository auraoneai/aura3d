import { ScientificImportError } from "../ScientificInput";
import type { ScientificToolpath } from "./ScientificFormatLoaders";

/** Build disjoint LINES accessors. Each segment contributes exactly its original two endpoints. */
export function projectGCode(path: ScientificToolpath, layer: number | undefined, maxElements: number, maxBytes: number) {
  if (layer !== undefined && (!Number.isSafeInteger(layer) || layer < 0)) {
    throw new ScientificImportError("SCIENTIFIC_INVALID_LIMIT", "GCode layer must be a non-negative integer");
  }
  const included = (i: number) => layer === undefined || path.layers[i] === layer;
  const deposits = (i: number) => path.extrusion[i]! > 0;
  let travel = 0, extrusion = 0;
  for (let i = 0; i < path.rapid.length; i++) {
    if (included(i)) {
      if (deposits(i)) extrusion++;
      else travel++;
    }
  }
  const segments = travel + extrusion;
  if (!segments) throw new ScientificImportError("SCIENTIFIC_MALFORMED", "No GCode segments in the selected layer");
  const byteLength = segments * 24;
  const sourceBytes = path.positions.byteLength + path.layers.byteLength + path.rapid.byteLength + path.feedRate.byteLength + path.extrusion.byteLength;
  if (segments * 2 > maxElements || byteLength > 64 * 1024 * 1024 || sourceBytes + byteLength > maxBytes) {
    throw new ScientificImportError("SCIENTIFIC_ALLOCATION_LIMIT", "GCode geometry exceeds output limit");
  }
  const bytes = new Uint8Array(byteLength), view = new DataView(bytes.buffer);
  const accessors = [], materials = [], primitives = [];
  let offset = 0;
  for (const depositing of [false, true]) {
    const count = 2 * (depositing ? extrusion : travel);
    if (!count) continue;
    const start = offset;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < path.rapid.length; i++) {
      if (!included(i) || deposits(i) !== depositing) continue;
      for (let c = 0; c < 6; c++) {
        const value = Math.fround(path.positions[i * 6 + c]!);
        if (!Number.isFinite(value)) throw new ScientificImportError("SCIENTIFIC_UNSUPPORTED", "GCode position exceeds float32 range");
        min[c % 3] = Math.min(min[c % 3]!, value);
        max[c % 3] = Math.max(max[c % 3]!, value);
        view.setFloat32(offset, value, true);
        offset += 4;
      }
    }
    primitives.push({ mode: 1, material: materials.length, attributes: { POSITION: accessors.length } });
    accessors.push({ bufferView: 0, byteOffset: start, componentType: 5126, type: "VEC3", count, min, max });
    materials.push({
      name: depositing ? "gcode-extrusion" : "gcode-travel",
      extensions: { KHR_materials_unlit: {} },
      pbrMetallicRoughness: { baseColorFactor: depositing ? [1, 0.27, 0.04, 1] : [0.08, 0.48, 1, 1], metallicFactor: 0 }
    });
  }
  const gltf = {
    asset: { version: "2.0", generator: "Aura3D GCode import" }, extensionsUsed: ["KHR_materials_unlit"],
    buffers: [{ uri: "data:application/octet-stream;base64,", byteLength }], bufferViews: [{ buffer: 0, byteLength }],
    accessors, materials, meshes: [{ primitives }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
  };
  const base64Length = 4 * Math.ceil(byteLength / 3);
  const stringBytes = 2 * (byteLength + base64Length + 4 * (JSON.stringify(gltf).length + base64Length));
  if (sourceBytes + byteLength + stringBytes > maxBytes) {
    throw new ScientificImportError("SCIENTIFIC_ALLOCATION_LIMIT", "GCode projection encoding exceeds output limit");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  gltf.buffers[0]!.uri += btoa(binary);
  return {
    url: "data:model/gltf+json," + encodeURIComponent(JSON.stringify(gltf)),
    losses: [{ code: "SCIENTIFIC_RENDER_ATTRIBUTE_LOSS", message: "Feed rate, extrusion quantity and source order remain on the GCode record." }]
  };
}
