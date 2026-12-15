// Native taps write world-space roots in requested order, the fog shader's
// actual transmission at each depth and one-based original PCG tree indices
// at surviving fragments (zero everywhere else). Never use batch-local IDs.
export function unpackFoliage(raw, frame, submission, probes, depths, treeCount, masks) {
  const { rootXYZ, transmission, treeIds } = raw ?? {};
  if (raw?.frame !== frame || raw.submissionFrameId !== submission || raw.origin !== "top-left" ||
      !(rootXYZ instanceof Float32Array) || rootXYZ.length !== 3 * probes.length ||
      !(transmission instanceof Float32Array) || transmission.length !== depths.length ||
      !(treeIds instanceof Uint32Array) || treeIds.length !== frame.width * frame.height ||
      masks.length !== treeIds.length ||
      new Set([rootXYZ.buffer, transmission.buffer, treeIds.buffer, masks.buffer]).size !== 4 ||
      !rootXYZ.every(Number.isFinite) || !transmission.every(v => v >= 0 && v <= 1)) {
    throw new Error("B04 invalid foliage readback");
  }
  const visible = new Set();
  for (let i = 0; i < treeIds.length; i++) {
    const id = treeIds[i];
    if (id > treeCount || (masks[i] === 4 && !id) || (id && masks[i] !== 4 && masks[i] !== 0)) {
      throw new Error("B04 mismatched foliage masks");
    }
    if (id) visible.add(id - 1);
  }
  if (!visible.size) throw new Error("B04 no visible tree IDs");
  return {
    roots: probes.map(({ index }, i) => ({ index, position: Array.from(rootXYZ.subarray(3*i, 3*i+3)) })),
    fog: depths.map((depth, i) => ({ depth, transmittance: transmission[i] })),
    visibleIds: [...visible].sort((a,b) => a-b)
  };
}
