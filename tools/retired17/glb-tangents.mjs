// Shared MikkTSpace tangent regeneration for generated GLBs. Mesh simplification
// can interpolate tangent frames into non-finite values, so normal-mapped
// primitives get fresh finite tangents after topology changes.
import { generateTangents } from 'mikktspace';

export function ensureFiniteTangents(doc, { regenerateExisting = false } = {}) {
  const buffer = doc.getRoot().listBuffers()[0];
  let generated = 0;
  let fallback = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (!prim.getMaterial()?.getNormalTexture()) continue;
      if (!regenerateExisting && prim.getAttribute('TANGENT')) continue;
      const position = prim.getAttribute('POSITION');
      const normal = prim.getAttribute('NORMAL');
      const uv = prim.getAttribute('TEXCOORD_0');
      if (!position || !normal || !uv) throw new Error('normal-mapped primitive missing POSITION/NORMAL/TEXCOORD_0');
      const pos = position.getArray();
      const nrm = normal.getArray();
      const uvs = uv.getArray();
      const indices = prim.getIndices()?.getArray();
      const idx = indices ? Array.from(indices) : undefined;
      const unPos = idx ? new Float32Array(idx.length * 3) : pos;
      const unNrm = idx ? new Float32Array(idx.length * 3) : nrm;
      const unUv = idx ? new Float32Array(idx.length * 2) : uvs;
      if (idx) {
        for (let j = 0; j < idx.length; j += 1) {
          const v = idx[j];
          unPos.set(pos.subarray(v * 3, v * 3 + 3), j * 3);
          unNrm.set(nrm.subarray(v * 3, v * 3 + 3), j * 3);
          unUv.set(uvs.subarray(v * 2, v * 2 + 2), j * 2);
        }
      }
      const raw = generateTangents(unPos, unNrm, unUv);
      for (let i = 3; i < raw.length; i += 4) raw[i] *= -1; // glTF UV handedness
      const vertexCount = pos.length / 3;
      const tangents = new Float32Array(vertexCount * 4);
      if (idx) {
        const first = new Map();
        idx.forEach((v, j) => { if (!first.has(v)) first.set(v, j); });
        for (const [v, j] of first) tangents.set(raw.subarray(j * 4, j * 4 + 4), v * 4);
      } else {
        tangents.set(raw);
      }
      let bad = 0;
      for (let i = 0; i < tangents.length; i += 4) {
        if (!Number.isFinite(tangents[i]) || !Number.isFinite(tangents[i + 1]) || !Number.isFinite(tangents[i + 2]) || Math.abs(tangents[i + 3]) !== 1) {
          tangents[i] = 1; tangents[i + 1] = 0; tangents[i + 2] = 0; tangents[i + 3] = 1;
          bad += 1;
        }
      }
      fallback += bad;
      prim.setAttribute('TANGENT', doc.createAccessor('TANGENT').setType('VEC4').setArray(tangents).setBuffer(buffer));
      generated += 1;
    }
  }
  return { generated, fallback };
}
