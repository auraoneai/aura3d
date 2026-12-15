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

// Check partial occlusion too. A reference flare can be visible on one
// side of the wall while some submitted flare fragments leak through it.
// The fixture camera is horizontal, even after the reset-loop azimuth cut.
function wallLeaks(sample, reference, camera) {
  const { width, height, ids } = sample;
  const [x,y,z] = camera.position;
  const dx = camera.target[0] - x, dz = camera.target[2] - z;
  const length = Math.hypot(dx,dz);
  const focal = height / (2 * Math.tan(camera.fov * Math.PI / 360));
  let count = 0;
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] !== 3 || reference.ids[i] === 3) continue;
    const u = (i % width + 0.5 - width/2) / focal;
    const v = (height/2 - Math.floor(i/width) - 0.5) / focal;
    const t = (1.15 - z) * length / (dz + dx*u);
    if (t > 0 && Math.abs(x + (dx - dz*u)*t/length) <= 0.65 && Math.abs(y + v*t - 2) <= 2) count++;
  }
  return count;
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
        (expected[2] > 0 || !actual[2]) && (state.burst || !actual[3]) && (!state.stopped || !actual[1]);
      // The independent reference resolves full occlusion even after a camera
      // cut. Do not classify a visible edge of the moving sphere as a leak.
      const leakedFlarePixels = !state.burst || !actual[3] ? 0 :
        !expected[3] ? actual[3] : wallLeaks(sample, reference, state.camera);
      frames.push({ index: frame, complete, leakedFlarePixels });
    },
    finish() {
      return measureGates({ spawnIds, expectedIds: Uint32Array.from({ length: capacity }, (_, i) => i),
        frames, smokeCoverage, referenceCoverage, retainedBytes });
    }
  };
}
