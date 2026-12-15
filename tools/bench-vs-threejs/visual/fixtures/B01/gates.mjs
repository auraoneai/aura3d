import { measureGates } from "./fixture.mjs";

function luma(linear, index) {
  const i = index * 3;
  return 0.2126 * linear[i] + 0.7152 * linear[i + 1] + 0.0722 * linear[i + 2];
}

// Each arm must supply its own aligned coat toggle. The isolation recipe
// starts with the coat disabled, so the alternate is then the coated image.
function profile(image, start, end, isolation) {
  const alternate = image.controls.alternate;
  const line = [];
  for (let i = start; i < end; i++) {
    const difference = luma(image.linear, i) - luma(alternate.linear, i);
    line.push(Math.max(0, isolation ? -difference : difference));
  }
  return line;
}

function paired(image) {
  const alt = image.controls?.alternate;
  return alt && alt.width === image.width && alt.height === image.height &&
    alt.linear.length === image.linear.length && alt.ids.length === image.ids.length &&
    alt.ids.every((id, i) => id === image.ids[i]);
}

export function createGateReader(seq = {}) {
  const isolation = seq.recipe === "isolation";
  let worst, trimPixels = 0, changes = 0;
  return {
    push({ frame, sample, reference }) {
      const { ids, width, height } = reference;
      if (width !== sample.width || height !== sample.height ||
          !paired(sample) || !paired(reference)) throw new Error("unpaired B01 capture");
      // Paint and light edits must exclude trim. The intentional trim
      // selection starts at 180. Compare against the same pose, since the
      // turntable makes previous-frame ID differences meaningless.
      const excluded = frame < 180;
      const beforeIds = [], afterIds = [];
      for (let i = 0; i < ids.length; i++) {
        if (ids[i] !== 3 && sample.ids[i] !== 3) continue;
        beforeIds.push(ids[i]);
        afterIds.push(sample.ids[i]);
        if (excluded) {
          trimPixels += Number(ids[i] === 3);
          changes += Number(ids[i] !== sample.ids[i]);
        }
      }
      let best, energy = 0;
      for (let y = 0; y < height; y++) {
        const limit = (y + 1) * width;
        for (let i = limit - width; i < limit;) {
          if (ids[i] !== 1) { i++; continue; }
          const start = i;
          while (i < limit && ids[i] === 1) i++;
          if (i - start < 2) continue;
          const line = profile(reference, start, i, isolation);
          const sum = line.reduce((a, b) => a + b, 0);
          if (sum > energy) {
            best = { start, end: i, line };
            energy = sum;
          }
        }
      }
      // A back-facing hood may be occluded for part of the orbit.
      if (!best || !beforeIds.length) return;
      const result = measureGates({
        highlight: profile(sample, best.start, best.end, isolation), referenceHighlight: best.line,
        beforeIds, afterIds
      });
      worst ??= result;
      for (const key of ["centroidErrorPx", "widthErrorPx", "coatEnergyError"]) {
        worst[key] = Math.max(worst[key], result[key]);
      }
    },
    finish() {
      if (!worst || !trimPixels) throw new Error("missing B01 hood highlight or excluded trim");
      return { ...worst, changedTrimIds: changes };
    }
  };
}
