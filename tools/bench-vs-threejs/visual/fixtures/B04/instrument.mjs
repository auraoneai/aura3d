import { observeGPU } from "./gpu-probes.mjs";
import { observe } from "./gl-probes.mjs";
import { controlSun } from "./csm-control.mjs";

// Both timed and visual runs use the same two physical sun maps. Only
// visual sessions attach native replays. A timing job never installs the taps.
export async function instrument(loader, options, load, sampleFrame, controls) {
  const aura = loader === "loadAura";
  const gpu = aura && options.backend === "webgpu";
  const native = options.captureMasks && (options.backend === "webgl2" || gpu) &&
    !options.readCascadeVisibility && typeof options.canvas?.getContext === "function";
  const control = !aura && options.CSM;
  if (!native && !control && !(aura && options.backend)) return load(loader,options);
  if (native && !aura && !control) throw new Error("B04 control requires r187 CSM");
  const input = { ...options };
  if (aura) {
    const lights = options.aura.lights;
    input.aura = { ...options.aura, lights: { ...lights,
      directional: spec => lights.directional({ ...spec, shadow: {
        ...spec.shadow, cascades: 2, maxDistance: 96, splitLambda: 0.5, blend: 0.1
      } })
    } };
  }
  let handle, sun, scene;
  const observer = native ? (gpu ? observeGPU(options.canvas) : observe(options.canvas,aura)) : null;
  const dispose = () => {
    try { sun?.dispose(); }
    finally { try { handle?.dispose(); } finally { observer?.dispose(); } }
  };
  try {
    if (native) {
      input.onDrawScene = data => { scene = data; };
      input.readSubmittedCascades = () => sun.submitted();
      input.readFoliage = ({ frame },metadata,probes) => observer.probes.read(frame,metadata,scene,probes);
      input.readCascadeVisibility = (context,metadata) => {
        const { rootProbes, viewDepthM } = controls(context.frame,scene);
        return input.readFoliage(context,metadata,{ rootIndices:rootProbes.map(p => p.index), depths:viewDepthM });
      };
    }
    handle = await load(loader,input);
    observer?.mounted?.();
    if (control) sun = controlSun(handle.context(),options);
    return {
      ...handle,
      frame(index) {
        const state = sampleFrame(index,options);
        sun?.before(state);
        if (observer) observer.probes.start(state);
        try {
          const result = handle.frame(index);
          sun?.after();
          return result;
        } finally { if (observer) observer.probes.finish(); }
      },
      dispose
    };
  } catch (err) { dispose(); throw err; }
}
