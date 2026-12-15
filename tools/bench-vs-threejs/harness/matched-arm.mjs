// Browser entry. Bundle separately for each benchmark arm. The device supplies
// only that arm's dependencies plus native attachment and timestamp readers.
export async function mountArm(job, options) {
  const { arm, id, width, height, resize, seed, recipe, loop } = job;
  if (!/^B(0[1-9]|10)$/.test(id) || !["three", "aura"].includes(arm) ||
      (arm === "aura" ? (!options.aura || options.three) :
        (options.aura || String(options.three?.REVISION) !== "187"))) {
    throw new Error("invalid or mixed benchmark runtime");
  }
  const { load } = options;
  const scene = await load({ ...options, width, height, seed, recipe, loop,
    resizeWidth: resize?.[0], resizeHeight: resize?.[1] });
  try { await options.mounted(scene); }
  catch (error) { await scene.dispose(); throw error; }
  let next = 0;
  const render = (index) => {
    const state = scene.frame(index);
    const [w, h] = loop === "reset" && index >= 180 ? resize : [width, height];
    if (state.index !== index || Math.round(state.time * 1e6) !== Math.round(index * 1e6 / 60) ||
        state.width !== w || state.height !== h || !state.camera) throw new Error("incorrect frame state " + index);
    return state;
  };
  return {
    setOverlayPass(mode) {
      if (job.id !== "B10" || job.mobilePass !== "lit" || job.mode !== "visual") throw new Error("unexpected overlay pass");
      return scene.setOverlayPass(mode);
    },
    async capture(index) {
      if (job.mode !== "visual" || next !== index || index >= 240) throw new Error("out-of-order capture");
      await options.beforeFrame(index);
      const state = render(next++);
      options.afterFrame(index, state);
      const result = await scene.capture();
      return { ...result, frame: index, timeUs: Math.round(state.time * 1e6),
        historyReset: state.historyReset, camera: state.camera };
    },
    async measure() {
      if (job.mode !== "timing" || next) throw new Error("invalid timing session");
      // Keep the whole loop in the browser. Resolve delayed queries only after
      // all frames have been submitted, outside of the timed draw callbacks.
      for (; next < 720; next++) {
        await options.beforeFrame(next);
        const state = render(next % 240);
        await options.afterFrame(next, state);
      }
      return options.resolveMeasurements();
    },
    dispose: () => scene.dispose()
  };
}
