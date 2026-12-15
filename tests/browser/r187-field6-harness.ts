import { camera, createAuraApp, lights, primitives, scene } from "@aura3d/engine";
import { auditArtDirection, snapshotForAudit, type GameArtDirection } from "@aura3d/game/art";

const tier = { particles: 0, shadowMap: 1024, cascades: 1, textureMax: 1024 } as const;
const direction: GameArtDirection = {
  id: "field6", genre: "billiards", fantasy: "Line up a shot under the table lights.",
  rebuildTier: "S-presentation", wave: 1, references: [], assets: [], audio: [], vfx: [],
  palette: { primary: ["#002200"], accent: "#ffffff" },
  lighting: {
    key: { type: "spot", colorTemperatureK: 3200, shadow: true },
    fill: "ibl", practicals: 3, environment: { background: "enclosed" }, exposureEV: 0
  },
  framing: { rig: "topDown", subjectHeightFraction: [0.5, 0.7], fovDeg: [35, 45], mobile: "both" },
  signatureEffect: "Intersecting shadows", criticalCategories: ["shadows"],
  tiers: { low: tier, medium: tier, high: tier, ultra: tier }
};

export interface Setup { spots: number; point: boolean; budget?: number }

// Measure whole frames with and without shadow refresh on the same static scene.
// A paired timer query covers every draw. Keep wall time separate on adapters
// without GPU timers and never attribute the entire frame to shadows.
async function timeFrame(gl: WebGL2RenderingContext, step: () => Promise<void>) {
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const query = timer && gl.createQuery();
  try {
    if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    const start = performance.now();
    try { await step(); } finally { if (query) gl.endQuery(timer.TIME_ELAPSED_EXT); }
    gl.finish();
    const wallMs = performance.now() - start;
    if (query) {
      for (let n = 0; n < 60; n++) {
        await new Promise(resolve => setTimeout(resolve, 5));
        if (gl.getParameter(timer.GPU_DISJOINT_EXT)) break;
        if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          return { wallMs, gpuMs: Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6 };
        }
      }
    }
    return { wallMs, gpuMs: null };
  } finally { if (query) gl.deleteQuery(query); }
}

async function measure({ spots, point, budget }: Setup) {
  const canvas = document.querySelector("canvas")!;
  let builder = scene().camera(camera.perspective({ position: [0, 9, 9], target: [0, 0, 0], fov: 40 }));
  if (point) builder = builder.add(lights.point({ name: "lamp", position: [-2, 3, 0], intensity: 300, distance: 20, shadow: true }));
  for (let i = 0; i < spots; i++) {
    builder = builder.add(lights.spot({
      name: i === 0 ? "key" : "spot-" + i, position: [i * 2 - 3, 6, 1], target: [0, 0, 0],
      angle: 0.8, penumbra: 0.1, distance: 24, intensity: 150 - i, shadow: true
    }));
  }
  const lighting = budget === undefined ? {} : { maxShadowedLights: budget };
  const app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, lighting,
    renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
    scene: builder.add(primitives.box({ name: "caster", size: 1, castShadow: true }).position(0, 0.5, 0))
      .add(primitives.plane({ name: "floor", size: [12, 1, 12], receiveShadow: true, castShadow: false }))
  });
  try {
    await app.ready();
    const gl = canvas.getContext("webgl2");
    if (!gl || !app.lighting || app.backend !== "webgl2") throw new Error("Missing production WebGL2 lighting");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const adapter = String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
    const step = async () => { await app.stepAsync!(1 / 60); };
    for (let i = 0; i < 4; i++) await step();
    app.lighting.setShadowAutoUpdate!(false);
    await step();
    const initial = app.lighting.diagnostics().shadowUpdates!;
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const cached = await timeFrame(gl, step);
      app.lighting.requestShadowUpdate!();
      const redraw = await timeFrame(gl, step);
      samples.push({ cached, redraw });
    }
    const diag = app.lighting.diagnostics();
    const snapshot = snapshotForAudit(app, { assets: {} });
    const faces = diag.shadows.filter(row => row.light.startsWith("local-")).map(row => {
      const counts = (row as { faceDrawCounts?: readonly number[] }).faceDrawCounts;
      if (!counts || !row.sampled) throw new Error("Missing submitted shadow faces for " + row.light);
      return counts;
    });
    const audit = (genre: GameArtDirection["genre"]) => auditArtDirection({ ...direction, genre }, snapshot, lighting)
      .filter(v => v.rule === "too-many-practicals" || v.rule === "no-shadowed-key");
    return {
      adapter, samples, faces, drops: snapshot.droppedLocalShadows ?? [], lights: snapshot.lights,
      renders: diag.shadowUpdates!.renders - initial.renders, reuses: diag.shadowUpdates!.reuses - initial.reuses,
      stealth: audit("stealth"), salvage: audit("underwater-salvage"), billiards: audit("billiards")
    };
  } finally { await app.disposeAsync(); }
}

declare global { interface Window { measureField6: typeof measure } }
window.measureField6 = measure;
