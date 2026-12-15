import { measureGates, measureWaterline, sampleFrame } from "./fixture.mjs";

// The staff is visible in the image. The surface directly under the eye,
// the buoy's origin, and optical input before absorption are not. Require
// aligned raw probes for those quantities, never the CPU reference values
// or a submitted error. No-shore/no-caustics passes still have absorption.
function probes(record, state) {
  const water = record.water;
  const { position } = state.camera;
  const buoy = state.transforms.buoy.position;
  if (!water || water.index !== state.index ||
      !Number.isFinite(water.surfaceAtEye) ||
      water.buoyPosition?.length !== 3 ||
      [0,2].some(i => Math.abs(water.buoyPosition[i] - buoy[i]) > 1e-5 ||
        !Number.isFinite(water.buoyPosition[i]))) {
    throw new Error("Missing or misregistered B05 water probes");
  }
  const { incident, transmitted, distance, disabledPool, poolControl } = water;
  if (!Number.isFinite(distance) || distance <= 0 ||
      ![incident, transmitted].every(v => Array.isArray(v) && v.length === 3) ||
      incident === transmitted || !incident.every(v => Number.isFinite(v) && v > 0)) {
    throw new Error("Missing B05 optical radiance pair");
  }
  if (![disabledPool, poolControl].every(v => Array.isArray(v) && v.length && v.length % 3 === 0) ||
      disabledPool.length !== poolControl.length || disabledPool === poolControl) {
    throw new Error("Missing B05 disabled-pool pair");
  }
  return {
    index: state.index, loop: state.loop, submerged: position[1] < water.surfaceAtEye,
    buoyHeight: water.buoyPosition[1], distance,
    transmission: transmitted.map((value, i) => typeof value === "number" ? value/incident[i] : NaN),
    disabledPool: disabledPool.slice(), poolControl: poolControl.slice()
  };
}

export function createGateReader(seq) {
  const observations = [];
  let staffError = 0;
  return {
    push({ frame, record, sample, reference }) {
      const { width, height } = sample;
      if (frame !== observations.length || record.frame !== frame ||
          reference.width !== width || reference.height !== height ||
          sample.ids.buffer === reference.ids.buffer || sample.linear.buffer === reference.linear.buffer) {
        throw new Error("Stale or unpaired B05 frame");
      }
      const state = { ...sampleFrame(frame, seq), width, height };
      const staff = image => measureWaterline(state, {
        index: frame, width, height, origin: "top-left", ids: image.ids, radiance: image.linear
      });
      // Reference must contain a measurable receiver too. Do not subtract
      // its error from the sample's absolute displacement from CPU height.
      staff(reference);
      const measured = staff(sample);
      observations.push(probes(record, state));
      staffError = Math.max(staffError, measured.heightErrorCm);
    },
    finish() {
      const result = measureGates(observations);
      return { ...result, heightErrorCm: Math.max(result.heightErrorCm, staffError) };
    }
  };
}
