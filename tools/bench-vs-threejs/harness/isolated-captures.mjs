import { calibrationCamera, opticalPass } from "../visual/fixtures/B05/probes.mjs";

// These controls run in separate visual sessions. They never enter the timing sample.
const controls = {
  B01: ["coatPass", "primary", "alternate"],
  B02: ["absorptionPass", "primary", "clear"],
  B03: ["roomPass", "direct", "reflection"],
  B05: ["waterIsolation", "full", "no-shore", "no-caustics", "optical-clear", "optical-absorbing"],
  B06: ["b06ShadowPass", "lit", "no-casters"],
  B08: ["revealEdge", false, true],
  B10: ["mobilePass", "lit", "unshadowed"]
};

export const controlKey = id => controls[id]?.[0];

export function captureVariants(job) {
  const spec = job.mode === "visual" && (job.id !== "B03" || job.recipe === "isolation") && controls[job.id];
  if (!spec) return [job];
  const [key, ...values] = spec;
  return values.map(value => ({ ...job, [key]: value }));
}

export function checkPair(job, frames, index, width, height) {
  const [key, ...values] = controls[job.id];
  if (frames.length !== values.length) throw new Error("missing visual control");
  const camera = JSON.stringify(frames[0].camera);
  if (!camera || !frames[0].camera) throw new Error("missing control camera");
  for (const [i, f] of frames.entries()) {
    const expectedCamera = job.id === "B05" && opticalPass(values[i]) ? JSON.stringify(calibrationCamera()) : camera;
    if (f.frame !== index || f.timeUs !== Math.round(index * 1e6 / 60) ||
        JSON.stringify(f.camera) !== expectedCamera || f[key] !== values[i] ||
        !(f.ids instanceof Uint32Array) || f.ids.length !== width * height ||
        !(f.radiance instanceof Float32Array) || f.radiance.length !== 3 * width * height ||
        !(f.display instanceof Uint8Array) || !f.display.length) throw new Error("misaligned " + job.id + " control");
    for (const other of frames.slice(0, i)) {
      if (other.ids.buffer === f.ids.buffer || other.radiance.buffer === f.radiance.buffer) {
        throw new Error("reused isolation planes");
      }
    }
  }
}

async function decode(bytes, width, height) {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height || info.channels !== 4) throw new Error("incorrect overlay dimensions");
  return data;
}

export async function composeCapture(job, frames, index, width, height) {
  checkPair(job, frames, index, width, height);
  const [first, second] = frames;
  const options = { ...job, resizeWidth: job.resize?.[0], resizeHeight: job.resize?.[1] };
  const inputs = frames.map(f => ({ ...f, width, height, index, arm: job.arm, backend: job.backend }));
  switch (job.id) {
    case "B01":
    case "B02":
      return { ...first, isolation: { variant: second[controlKey(job.id)] } };
    case "B03": {
      // On the direct-only mirror, score the location where the reflection
      // would have appeared. Never replace the direct color or radiance.
      const { fixture } = await import("../visual/fixtures/B03/fixture.mjs");
      const chair = fixture.masks.indexOf("off-screen-chair") + 1;
      const ids = first.ids.slice();
      let projected = 0;
      for (let i = 0; i < ids.length; i++) {
        if (ids[i] === chair) throw new Error("unexpected reflection in direct pass");
        if (second.ids[i] !== chair) continue;
        if (ids[i] !== 0) throw new Error("reflection overlaps another room mask");
        ids[i] = chair;
        projected++;
      }
      return { ...first, ids, isolation: { projectedChairPixels: projected } };
    }
    case "B05": {
      const fixture = await import("../visual/fixtures/B05/fixture.mjs");
      const resized = options.loop === "reset" && index >= 180;
      const state = fixture.sampleFrame(index, { ...options, width: resized ? height : width, height: resized ? width : height });
      const { ids, ...measurement } = fixture.measureWaterEffects(state, ...inputs.slice(0, 3));
      const edge = fixture.measureWaterline(state, { ...inputs[0], origin: "top-left" });
      const water = fixture.produceWaterRecord(state, first.waterObservation, inputs[3], inputs[4]);
      return { ...first, ids, water, isolation: { ...measurement, ...edge } };
    }
    case "B06": {
      const { measureShadowPair } = await import("../visual/fixtures/B06/fixture.mjs");
      const { ids, ...isolation } = measureShadowPair(...inputs);
      return { ...first, ids, isolation };
    }
    case "B08": {
      const fixture = await import("../visual/fixtures/B08/fixture.mjs");
      const scene = fixture.buildScene(options);
      const state = scene.update(index);
      const { hudPixels, targetHudPixels, hiddenEdgeSamples } = fixture.measureOverlay(
        { ...state, controls: scene.controls(state) },
        { ids: first.ids, rgba: await decode(first.display, width, height) },
        { index, ids: second.ids, rgba: await decode(second.display, width, height) });
      if (hudPixels.some((value, i) => value !== targetHudPixels[i])) throw new Error("graded HUD pixel");
      return { ...first, isolation: { hiddenEdgeSamples, hudPixelCount: hudPixels.length } };
    }
    case "B10": {
      const { composeMobileFrame } = await import("../visual/fixtures/B10/composite.mjs");
      const { overlays, ...base } = first;
      const result = composeMobileFrame(base, second, overlays);
      return { ...result, isolation: result.mobileCoverage };
    }
    default: throw new Error("unexpected control");
  }
}
