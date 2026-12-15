import { measureGates, optics, sampleFrame } from "./fixture.mjs";

// Stay inside one connected row of the optical object. Never count the
// silhouette or a jump across a hole in the mask as a stripe transition.
function scan({ ids, width, height }, sample) {
  let best;
  for (let y = 0; y < height; y++) {
    const limit = (y + 1) * width;
    for (let i = limit - width; i < limit;) {
      if (ids[i] !== 1 || sample.ids[i] !== 1) { i++; continue; }
      const start = i;
      while (i < limit && ids[i] === 1 && sample.ids[i] === 1) i++;
      const span = i - start;
      if (span >= 5 && (!best || span > best.span)) best = { start: start + 1, end: i - 1, span };
    }
  }
  return best;
}

function displayLine({ rgb }, { start, end }) {
  const line = [];
  for (let i = 3 * start; i < 3 * end; i += 3) {
    line.push((0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]) / 255);
  }
  return line;
}

function edge({ rgb }, { start, end }, anchor) {
  return [0, 1, 2].map(channel => {
    let weight = 0, moment = 0;
    for (let x = Math.max(1, anchor - 4); x <= Math.min(end - start - 1, anchor + 4); x++) {
      const i = 3 * (start + x) + channel;
      const gradient = Math.abs(rgb[i] - rgb[i - 3]);
      weight += gradient;
      moment += gradient * (x - 0.5);
    }
    if (!weight) throw new Error("missing B02 RGB edge");
    return moment / weight;
  });
}

// Restrict the analytic normal-incidence control to the middle tenth of
// the cylinder. Oblique paths at the silhouette are substantially longer.
function transmission(image, mask) {
  const clear = image.controls?.clear;
  if (!clear || clear.width !== image.width || clear.height !== image.height ||
      clear.ids.length !== image.ids.length || clear.linear.length !== image.linear.length ||
      !clear.ids.every((id, i) => id === image.ids[i])) throw new Error("unpaired B02 clear control");
  const energy = [0, 0, 0], incident = [0, 0, 0];
  for (let y = 0; y < image.height; y++) {
    const limit = (y + 1) * image.width;
    for (let i = limit - image.width; i < limit;) {
      if (mask[i] !== 2) { i++; continue; }
      const start = i;
      while (i < limit && mask[i] === 2) i++;
      const inset = Math.floor((i - start) * 0.45);
      for (let j = start + inset; j < i - inset; j++) {
        if (image.ids[j] !== 2) continue;
        for (let c = 0; c < 3; c++) {
          energy[c] += image.linear[3 * j + c];
          incident[c] += clear.linear[3 * j + c];
        }
      }
    }
  }
  if (incident.some(x => !(x > 0))) throw new Error("missing clear vessel energy");
  return energy.map((value, c) => value / incident[c]);
}

export function createGateReader(seq = {}) {
  const mounts = [], fringePx = [], expectedFringePx = [], transmittance = [], expectedTransmittance = [];
  let stripeLuma;
  return {
    push({ frame = 0, record, sample, reference }) {
      if (reference.width !== sample.width || reference.height !== sample.height) throw new Error("unpaired B02 capture");
      mounts.push(record.visible === true && record.fallback === false &&
        record.errors?.length === 0 && record.missingDraws === 0);
      if (reference.ids.includes(2)) {
        transmittance.push(...transmission(sample, reference.ids));
        const state = sampleFrame(frame, seq);
        const expected = reference.controls?.clear ? transmission(reference, reference.ids)
          : state.transmission === 0 ? [1, 1, 1] : optics(state).transmittance;
        expectedTransmittance.push(...expected);
      }
      const region = scan(reference, sample);
      if (!region) return;
      // The initial camera faces the card. Later angles may be edge-on.
      stripeLuma ??= displayLine(sample, region);
      const line = displayLine(reference, region);
      let delta = 0, anchor;
      for (let x = 1; x < line.length; x++) {
        const gradient = Math.abs(line[x] - line[x - 1]);
        if (gradient > delta) { delta = gradient; anchor = x; }
      }
      if (!anchor) return;
      expectedFringePx.push(...edge(reference, region, anchor));
      fringePx.push(...edge(sample, region, anchor));
    },
    finish() {
      return measureGates({ stripeLuma, fringePx, expectedFringePx, transmittance, expectedTransmittance, mounts });
    }
  };
}
