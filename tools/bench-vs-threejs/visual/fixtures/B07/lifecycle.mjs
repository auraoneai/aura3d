import { hook, observeGL } from "../../../harness/device-gl-ledger.mjs";
import { observeGPU } from "../../../harness/device-gpu-ledger.mjs";

// Isolate stop/dispose replays from the measured canvas and its timestamp
// queries. Count surviving API allocations, not peak live-frame memory.
export async function measureStops(load, options) {
  const doc = options.canvas.ownerDocument;
  const canvas = doc.createElement("canvas");
  const replay = { ...options, canvas, requestTargets: undefined, captureMasks: false };
  const undo = [], ledgers = new Set();
  let gl;
  try {
    if (options.backend === "webgpu") {
      const proto = doc.defaultView.GPUAdapter.prototype;
      const request = proto.requestDevice;
      hook(proto, "requestDevice", () => async function (...args) {
        const device = await request.apply(this, args);
        const ledger = observeGPU(device, undo);
        ledgers.add(ledger);
        hook(device, "destroy", destroy => () => {
          destroy();
          ledgers.delete(ledger);
        }, undo);
        return device;
      }, undo);
    } else {
      hook(canvas, "getContext", get => (type, ...args) => {
        const context = get(type, ...args);
        if (type === "webgl2" && context && !gl) {
          gl = context;
          ledgers.add(observeGL(gl, undo));
        }
        return context;
      }, undo);
    }
    const bytes = () => Array.from(ledgers).reduce((sum, ledger) => sum + ledger.read().steadyBytes, 0);
    const samples = [bytes()];
    for (let i = 0; i < 100; i++) {
      const scene = await load(replay);
      try {
        for (const ledger of ledgers) ledger.begin();
        scene.frame(60);
        const burst = bytes();
        scene.frame(180);
        if (burst <= samples.at(-1) || !Array.from(ledgers).some(l => l.read().passes.some(p => p.draws)))
          throw new Error("missing B07 replay allocations or draws");
      } finally { await scene.dispose(); }
      samples.push(bytes());
    }
    return samples;
  } finally {
    while (undo.length) undo.pop()();
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
