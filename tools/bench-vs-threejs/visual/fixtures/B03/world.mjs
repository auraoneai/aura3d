// Shared, renderer-neutral shot clock and measurement guards for B03–B05.
// Renderer modules are injected by the isolated browser harness only.
export function shot(index, { loop = "continuous", recipe = "matched", width = 1920, height = 1080 } = {}) {
  if (!Number.isInteger(index) || index < 0 || index >= 240) throw new RangeError("Expected frame 0…239");
  if (!["continuous", "reset"].includes(loop)) throw new RangeError("Invalid loop");
  if (![width, height].every(n => Number.isInteger(n) && n > 0)) throw new RangeError("Invalid dimensions");
  if (!["default", "matched", "isolation"].includes(recipe)) throw new RangeError("Invalid recipe");
  const reset = loop === "reset";
  const resized = reset && index >= 180;
  return {
    index, loop, recipe, resized, time: index / 60, cut: reset && index === 120, resize: reset && index === 180,
    historyReset: index === 0 || (reset && (index === 120 || index === 180)),
    cutOffset: reset && index >= 120 ? 0.8 : 0, progress: index / 239,
    width: resized ? height : width, height: resized ? width : height
  };
}

export function camera(position, target, fov) {
  return { position, target, fov, near: 0.05, far: 500 };
}

export function box(name, position, size, color, extra = {}) {
  return { kind: "box", name, position, size, color, ...extra };
}

export function sunPosition(elevation) {
  const theta = elevation * Math.PI / 180;
  const side = Math.cos(theta) * 100 / Math.SQRT2;
  return [side, 100 * Math.sin(theta), side];
}

export function requireSamples(samples, label) {
  if (!samples?.length) throw new RangeError("Missing " + label + " samples");
  return samples;
}

export function measure(value, label) {
  if (!Number.isFinite(value)) throw new RangeError("Invalid " + label + " measurement");
  return value;
}

export function count(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid " + label + " count");
  return value;
}

export function relativeError(actual, reference) {
  measure(actual, "observed");
  if (measure(reference, "reference") <= 0) throw new RangeError("Expected positive reference");
  return Math.abs(actual - reference) / reference;
}

// The reference arm provides analytic probes only. Never promote these to
// image evidence. Radiance frames must come from the independent offline run.
export function loaders(buildScene, sampleFrame, controls) {
  const load = async (arm, options = {}) => {
    const scene = buildScene(options);
    const session = arm === "reference" ? null :
      await (await import("./mount.mjs")).mount(arm, scene, sampleFrame(0, options), options);
    let disposed = false;
    let latest;
    return {
      context() {
        if (disposed) throw new Error("disposed fixture");
        return session?.inputs;
      },
      frame(index) {
        if (disposed) throw new Error("Disposed fixture");
        latest = undefined;
        const state = sampleFrame(index, options);
        if (session) session.render(state);
        latest = state;
        return session ? state : { ...state, controls: controls(state, scene) };
      },
      async capture() {
        if (!session && latest && !disposed && options.readReference) return options.readReference(latest);
        if (disposed || !session || !latest || !options.captureAttachments) {
          throw new Error("An active rendered frame and attachment reader are required");
        }
        return options.captureAttachments({ ...session.inputs, canvas: options.canvas, frame: latest });
      },
      dispose() {
        if (!disposed) session?.dispose();
        disposed = true;
      }
    };
  };
  return {
    loadAura: options => load("aura", options),
    loadComparator: options => load("three", options),
    loadReference: options => load("reference", options)
  };
}
