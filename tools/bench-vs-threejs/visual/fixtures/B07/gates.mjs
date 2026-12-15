import { fixture, measureGates, sampleFrame } from "./fixture.mjs";
import { list } from "../B06/paired.mjs";

function counts({ width, height, ids }) {
  if (ids.length !== width * height || !ids.length) throw new Error("invalid B07 mask size");
  const out = new Uint32Array(fixture.masks.length + 1);
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] >= out.length) throw new Error("unknown B07 mask");
    out[ids[i]]++;
  }
  return out;
}

// A spark ROI is not an enumeration of launched particles. Hidden particles
// still count, and a live-frame memory reading cannot prove disposal.
export function createGateReader(seq) {
  const capacity = seq.sparks ?? fixture.variants[0].sparks;
  if (!fixture.variants.some(v => v.sparks === capacity)) throw new Error("invalid B07 capacity");
  const frames = [], smokeCoverage = [], referenceCoverage = [];
  let spawnIds, retainedBytes;
  return {
    push({ frame, record, sample, reference }) {
      if (frame !== frames.length || sample.width !== reference.width || sample.height !== reference.height)
        throw new Error("unpaired or out-of-order B07 capture");
      const state = sampleFrame(frame, seq);
      const actual = counts(sample), expected = counts(reference);
      if (!frame) spawnIds = Array.from(list(record.telemetry?.spawnIds, "B07 spawn IDs"));
      if (frame === 239) {
        retainedBytes = Array.from(list(record.telemetry?.retainedBytes, "B07 post-disposal bytes"));
        if (retainedBytes.some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error("invalid B07 byte count");
      }
      if (expected[2]) {
        smokeCoverage.push(actual[2] / sample.ids.length);
        referenceCoverage.push(expected[2] / reference.ids.length);
      }
      // For a zero reference population a ratio is undefined. Unexpected
      // smoke after stop or a completely missing layer is a partial frame.
      const complete = record.missingDraws === 0 && record.errors?.length === 0 &&
        expected.subarray(1).every((count, i) => !count || actual[i + 1] > 0) &&
        (expected[2] > 0 || !actual[2]) && (!state.stopped || !(actual[1] || actual[3]));
      // The independent reference resolves full occlusion even after a camera
      // cut. Do not classify a visible edge of the moving sphere as a leak.
      const leakedFlarePixels = state.burst && !expected[3] ? actual[3] : 0;
      frames.push({ index: frame, complete, leakedFlarePixels });
    },
    finish() {
      return measureGates({ spawnIds, expectedIds: Uint32Array.from({ length: capacity }, (_, i) => i),
        frames, smokeCoverage, referenceCoverage, retainedBytes });
    }
  };
}
