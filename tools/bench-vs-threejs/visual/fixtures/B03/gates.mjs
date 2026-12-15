import { fixture, measureGates, measureOpenings, redBounce } from "./fixture.mjs";

const receiver = fixture.masks.indexOf("red-bounce") + 1;
const chair = fixture.masks.indexOf("off-screen-chair") + 1;

// On the grey step faces direct illumination is achromatic, and the
// indirect emitters are red. Integrate the excess over the same projected
// receiver in both captures. Missing geometry contributes no returned light.
function redExcess(image, i) {
  const rgb = image.linear, p = 3*i;
  return rgb[p] - (rgb[p+1] + rgb[p+2])/2;
}

export function createGateReader(seq = {}) {
  let worstEdge, worstRatio, missingChair = 0, planarFrames = 0;
  return {
    push({ sample, reference }) {
      // The direct arm deliberately removes both the reflection and the
      // indirect emitters. It needs a paired reflection control at this pose.
      const direct = seq.recipe === "isolation";
      const lit = direct ? sample.controls?.reflection : sample;
      const target = direct ? reference.controls?.reflection : reference;
      if (!lit || !target) throw new Error("Missing B03 paired reflection controls");
      const { width, height, ids } = reference;
      if (![sample, reference, lit, target].every(image => image.width === width && image.height === height &&
          image.linear instanceof Float32Array && image.linear.length === 3*width*height) ||
          sample.linear.buffer === reference.linear.buffer || lit.linear.buffer === target.linear.buffer ||
          (direct && (sample.linear.buffer === lit.linear.buffer || reference.linear.buffer === target.linear.buffer))) {
        throw new Error("Expected registered independent B03 captures");
      }
      const opening = measureOpenings(reference, sample.ids, ids);
      if (opening.edgePixels && (!worstEdge ||
          opening.leakedPixels * worstEdge.edgePixels > worstEdge.leakedPixels * opening.edgePixels)) {
        worstEdge = opening;
      }
      const reflection = direct ? measureOpenings(target, lit.ids, target.ids) : opening;
      if (target.ids.includes(chair)) {
        planarFrames++;
        if (!reflection.chairPixels) missingChair++;
      }
      let expected = 0, observed = 0;
      for (let i = 0; i < ids.length; i++) {
        if (target.ids[i] !== receiver) continue;
        expected += redExcess(target, i);
        if (lit.ids[i] === receiver) observed += redExcess(lit, i);
      }
      if (![expected, observed].every(Number.isFinite)) throw new Error("Nonfinite B03 receiver");
      if (expected > 0) {
        const ratio = observed/expected;
        if (worstRatio === undefined || Math.abs(ratio-1) > Math.abs(worstRatio-1)) worstRatio = ratio;
      }
    },
    finish() {
      if (!worstEdge || worstRatio === undefined || !planarFrames) {
        throw new Error("Missing B03 reference opening, indirect receiver or planar chair");
      }
      // The three regions need not be visible simultaneously. Calibrate
      // relative red response to the fixture's lux scale for its relative
      // error calculation. This is not an absolute lux measurement.
      const result = measureGates([{ ...worstEdge, redBounceLux: redBounce()*worstRatio }]);
      return { ...result, missingChair };
    }
  };
}
