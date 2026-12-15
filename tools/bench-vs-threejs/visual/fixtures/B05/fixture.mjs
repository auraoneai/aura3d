export { measureWaterEffects, assertWaterSequence } from "./effects.mjs";
import { opticalPass, opticalScene, calibrationCamera } from "./probes.mjs";
export { produceWaterRecord } from "./probes.mjs";
import { staff, readStaff } from "./waterline.mjs";
import { box, camera, loaders, measure, relativeError, requireSamples, shot, sunPosition } from "../B03/world.mjs";

export const fixture = {
  id: "B05", masks: ["shore-foam", "buoy", "waterline", "caustic-centroid", "submerged-chart"],
  assets: [{
    path: "apps/showcase-tidebound/assets/meshy/tbMeshySkiff.glb",
    sha256: "2ab3efcc26cc7585db422ef675aee724b25034b8c1c68dafa3ea91724d98122e",
    license: "CC0-1.0", bounds: [1.903,0.567,0.722], transform: "World scale 1, center 0.12 m above local ocean height"
  }],
  absorption: [0.45,0.09,0.06],
  waves: [
    { directionDeg: 20, wavelength: 12, steepness: 0.055, speed: 0.55 },
    { directionDeg: 75, wavelength: 8, steepness: 0.035, speed: 0.4 },
    { directionDeg: 140, wavelength: 4.8, steepness: 0.025, speed: 0.3 }
  ]
};

// Independent double-precision deep-water dispersion reference. Deliberately
// uses neither the engine's packed uniforms nor its heightAt implementation.
export function heightAt(x, z, seconds, waves = fixture.waves) {
  let h = 0;
  for (const wave of waves) {
    const radians = wave.directionDeg * Math.PI / 180;
    const cycles = (Math.cos(radians) * x + Math.sin(radians) * z) / wave.wavelength;
    const hz = wave.speed * Math.sqrt(9.81 / (2 * Math.PI * wave.wavelength));
    h += wave.steepness * wave.wavelength / (2 * Math.PI) * Math.sin(2 * Math.PI * (cycles - hz * seconds));
  }
  return h;
}

export function attenuation(distance) {
  if (measure(distance, "distance") < 0) throw new RangeError("Negative optical distance");
  return fixture.absorption.map(k => Math.exp(-k * distance));
}

export function sampleFrame(index, options = {}) {
  const state = shot(index, options);
  if (opticalPass(options.waterIsolation)) return { ...state, camera: calibrationCamera(), transforms: {}, sun: [0,100,8] };
  const { progress: u, time: t } = state;
  const eye = [state.cutOffset, 2 - 3 * u, 6 - 4 * u];
  // Integrate current continuously at reversal. Changing the sign of t here
  // would jump four seconds of normal-map phase at frame 120.
  const current = index < 120 ? 0.6 : -0.6;
  const offset = 0.6 * (t <= 2 ? t : 4 - t);
  const transforms = {
    skiff: { position: [-1.4, heightAt(-1.4,-1,t) + 0.12, -1] },
    buoy: { position: [0.94, heightAt(0.94,0,t), 0] }
  };
  for (let i = 0; i < 16; i++) transforms["tracer-" + i] = { position: [5 + 0.3 * (i % 3), 0.03, -3 - i * 0.8 + offset] };
  return {
    ...state, camera: camera(eye, [0,-0.4,-3], 62), transforms, current, offset, sun: sunPosition(35),
    submerged: eye[1] < heightAt(eye[0], eye[2], t)
  };
}

export function buildScene(options = {}) {
  if (opticalPass(options.waterIsolation)) return opticalScene(fixture, options.waterIsolation);
  const initial = sampleFrame(0, options).transforms;
  const poolEnabled = options.recipe !== "isolation";
  const nodes = [
    staff(),
    box("seabed", [0,-2.15,0], [128,0.1,128], "#b0a77a"),
    box("shelf", [-4.2,-0.11,-1], [2.8,0.22,9], "#c6b895"),
    box("pool-base", [-5,0.27,-9], [3.4,0.54,4.4], "#947e63"),
    { kind: "model", name: "skiff", asset: fixture.assets[0], dynamic: true, ...initial.skiff },
    { kind: "sphere", name: "buoy", mask: "buoy", size: [0.38,0.45,0.38], color: "#ed4b1c", dynamic: true, ...initial.buoy }
  ];
  for (let x = -6; x < 6; x++) for (let z = -8; z < 5; z++) {
    nodes.push(box("chart-" + x + "/" + z, [(x + 0.5)*0.45,-2.08,(z + 0.5)*0.45],
      [0.445,0.04,0.445], ((x + z) & 1) ? "#efefef" : "#40556c", { mask: "submerged-chart" }));
  }
  for (let i = 0; i < 16; i++) {
    const name = "tracer-" + i;
    nodes.push(box(name, initial[name].position, [0.09,0.02,0.16], "#f3fafc", { dynamic: true }));
  }
  // Adjacent bodies share a boundary, never a coincident top face.
  const water = [
    { id: "ocean", kind: "ocean", bounds: [-124, -64, 4, 64], height: 0, waves: fixture.waves },
    { id: "river", kind: "river", bounds: [4,-26,7,6], height: 0, waves: [{ directionDeg: 90, wavelength: 2, steepness: 0.02, speed: 0.4 }] }
  ];
  if (poolEnabled) water.push({ id: "pool", kind: "pool", bounds: [-6.5,-11,-3.5,-7], height: 0.6,
    waves: [{ directionDeg: 0, wavelength: 1, steepness: 0.01, speed: 0.25 }] });
  const { waterIsolation } = options;
  if (waterIsolation !== undefined && !["full", "no-shore", "no-caustics"].includes(waterIsolation)) {
    throw new Error("Unknown B05 water isolation mode");
  }
  // The ID pass cannot distinguish water effects. Only separate, aligned
  // linear captures may be used for these two masks.
  const maskGaps = waterIsolation ? {} : {
    "shore-foam": "Requires the water shader's shore foam coverage",
    "caustic-centroid": "Requires the isolated caustic contribution on submerged receivers"
  };
  return { id: fixture.id, masks: fixture.masks, maskGaps, ...(waterIsolation ? { waterIsolation } : {}), nodes, background: "#97c5d2", water, absorption: fixture.absorption, assets: fixture.assets };
}

export function measureWaterline(state, attachments) {
  const samples = readStaff(state, attachments, fixture.masks.indexOf("waterline") + 1);
  const errors = samples.map(({ position: [x,y,z] }) => Math.abs(y - heightAt(x,z,state.time)));
  return { samples, heightErrorCm: 100 * Math.max(...errors) };
}

// Read one attachment pair at a time. Retain the measured edges for audit
// without holding 240 full-resolution float and integer buffers in memory.
export async function measureWaterlineSequence(readFrame, options = {}) {
  const frames = [];
  let heightErrorCm = 0;
  for (let index = 0; index < 240; index++) {
    const state = sampleFrame(index, options);
    const measured = measureWaterline(state, await readFrame(state));
    frames.push({ index, ...measured });
    heightErrorCm = Math.max(heightErrorCm, measured.heightErrorCm);
  }
  return { frames, heightErrorCm };
}

export function controls(state) {
  const [x,y,z] = state.camera.position;
  return { waterClearance: y - heightAt(x,z,state.time), buoyHeight: heightAt(0.94,0,state.time),
    opticalTargets: [0,1,2].map(attenuation), currentMps: state.current };
}

export function measureGates(observations) {
  let heightErrorCm = 0, nonfinite = 0, changedDisabledPool = 0, attenuationError = 0;
  let observedCross = -1, referenceCross = -1;
  if (observations?.length !== 240) throw new Error("Expected full B05 loop");
  const includeStaff = observations.some(o => o && "waterline" in o);
  for (const [index, o] of observations.entries()) {
    if (o.index !== index || typeof o.submerged !== "boolean") throw new Error("Missing ordered water sample");
    const state = sampleFrame(index, { loop: o.loop });
    if (referenceCross < 0 && state.submerged) referenceCross = index;
    if (observedCross < 0 && o.submerged) observedCross = index;
    if (includeStaff) {
      if (!o.waterline) throw new Error("Missing waterline frame");
      const frame = sampleFrame(index, { loop: o.loop, width: o.width, height: o.height });
      heightErrorCm = Math.max(heightErrorCm, measureWaterline(frame, o.waterline).heightErrorCm);
    }
    const reference = state.transforms.buoy.position[1];
    if (!Number.isFinite(o.buoyHeight)) nonfinite++;
    else heightErrorCm = Math.max(heightErrorCm, 100 * Math.abs(o.buoyHeight - reference));
    const pool = requireSamples(o.disabledPool, "disabled pool");
    if (pool.length !== o.poolControl?.length) throw new Error("Invalid pool dimensions");
    for (let j = 0; j < pool.length; j++) {
      if (!Number.isFinite(pool[j]) || !Number.isFinite(o.poolControl[j])) nonfinite++;
      if (pool[j] !== o.poolControl[j]) changedDisabledPool++;
    }
    if (o.transmission?.length !== 3) throw new Error("Expected RGB transmission");
    attenuation(o.distance).forEach((expected, i) => {
      if (!Number.isFinite(o.transmission[i])) nonfinite++;
      else attenuationError = Math.max(attenuationError, relativeError(o.transmission[i], expected));
    });
  }
  if (referenceCross < 0 || observedCross < 0) throw new Error("No underwater crossing captured");
  return { heightErrorCm, crossingErrorFrames: Math.abs(observedCross - referenceCross), nonfinite, changedDisabledPool, attenuationError };
}

export const { loadAura, loadComparator, loadReference } = loaders(buildScene, sampleFrame, controls);
