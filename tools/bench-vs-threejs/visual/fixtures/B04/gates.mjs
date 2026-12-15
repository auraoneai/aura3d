import { buildDrawScene, controls, fixture, measureGates, sampleFrame } from "./fixture.mjs";

function treeIds(ids) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      !ids.every(id => Number.isInteger(id) && id >= 0 && id < fixture.trees)) {
    throw new Error("B04 missing or invalid visible tree instance IDs");
  }
  return ids;
}

// A crossing is between pixel centres. Both endpoints of each interpolation
// must belong to one continuous run of projected hillside in the ID plane.
function validateEdges({ cascadeBands, cascadeEdges }, { width, height, ids }) {
  if (!Array.isArray(cascadeBands) || !cascadeBands.length || cascadeBands.length > 3 ||
      !Array.isArray(cascadeEdges)) throw new Error("B04 missing cascade observations");
  const id = fixture.masks.indexOf("cascade-boundaries") + 1;
  const seen = new Set();
  for (const { index, row, before, after } of cascadeEdges) {
    const band = cascadeBands[index];
    if (!Number.isInteger(index) || band?.index !== index || band.row !== row ||
        !Number.isInteger(row) || row < 0 || row >= height ||
        ![before, after].every(x => Number.isFinite(x) && x >= 0.5 && x <= width - 0.5 &&
          x >= band.left + 0.5 && x <= band.right + 0.5)) throw new Error("B04 invalid cascade crossing");
    for (let x = Math.floor(Math.min(before, after)-0.5); x <= Math.ceil(Math.max(before, after)-0.5); x++) {
      if (ids[row*width+x] !== id) throw new Error("B04 edge outside receiver mask");
    }
    seen.add(index);
  }
  if (seen.size !== cascadeBands.length) throw new Error("B04 missing split observations");
  return cascadeEdges;
}

// Region IDs are shared across instances. They cannot establish subpixel
// world drift, fog transmission or which individual tree disappeared.
export function createGateReader(seq) {
  const scene = buildDrawScene(seq);
  let submission = 0, result;
  return {
    push({ frame, record, sample, reference }) {
      const { width, height } = sample;
      const { foliage, shadowSubmission } = record;
      if (record.frame !== frame || reference.width !== width || reference.height !== height ||
          !Number.isSafeInteger(shadowSubmission) || shadowSubmission <= submission ||
          !sample.ids.includes(2) || !reference.ids.includes(2) ||
          !sample.ids.includes(4) || !reference.ids.includes(4)) throw new Error("B04 stale or unpaired capture");
      const state = { ...sampleFrame(frame, seq), width, height };
      const { rootProbes, viewDepthM } = controls(state, scene);
      if (foliage?.roots?.length !== rootProbes.length || foliage.fog?.length !== viewDepthM.length) {
        throw new Error("B04 missing root positions or fog probes");
      }
      const roots = rootProbes.map(({ index, rest }, i) => {
        const observed = foliage.roots[i];
        if (observed?.index !== index) throw new Error("B04 mismatched root instance");
        return { rest, observed: observed.position };
      });
      const fog = viewDepthM.map((depth, i) => {
        const point = foliage.fog[i];
        if (point?.depth !== depth || !(point.transmittance >= 0 && point.transmittance <= 1)) {
          throw new Error("B04 mismatched fog probe");
        }
        return { depth, observed: point.transmittance };
      });
      const measured = measureGates([{ roots, fog, cascadeEdges: validateEdges(record, sample),
        visibleIds: treeIds(foliage.visibleIds), expectedIds: treeIds(seq.reference.frames[frame].visibleIds) }]);
      submission = shadowSubmission;
      if (!result) result = measured;
      else {
        for (const k of ["rootDriftMm", "transmittanceError", "shadowDiscontinuityPx"]) {
          result[k] = Math.max(result[k], measured[k]);
        }
        result.lodHoles += measured.lodHoles;
      }
    },
    finish() {
      if (!result) throw new Error("B04 no exterior captures");
      return result;
    }
  };
}
