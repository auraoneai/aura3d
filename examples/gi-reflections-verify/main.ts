/**
 * GPU verification route for the gi-reflections lane (gap rows 7, 8, 9).
 *
 *   ?case=<id>&backend=webgl2|webgpu
 *
 * The app sets `data-aura3d-ready="true"` on <body> after its first complete frame. From then on this page samples
 * every animation frame: the frame interval and the scene-lighting report (`diagnostics().renderer.runtime
 * .sceneLighting`: tracing backend, DDGI relative change per update, GPU completion time of the GI work, BVH size).
 * After warm-up it measures `FRAME_SAMPLES` intervals and publishes `window.__GI_VERIFY__` (case id, backend, median
 * and p95 frame interval in ms, `ddgiConvergedMs` = ms after ready until the DDGI relative change first stays at or
 * below 0.02 for 10 consecutive frames, `bvhReadyMs`, `ddgiConvergedAfterBvhMs`, `maxFrameMs` (longest frame interval
 * after ready), `lightmapCompleteMs`, `gpuMsMedian`, the scene-lighting report and the
 * lighting/scene warnings) and sets `data-gi-verify="done"` on <body>. Capture the canvas after that.
 */
import { camera, createAuraApp, effects, lighting, lights, material, primitives, scene, type AuraApp } from "@aura3d/engine";

type Backend = "webgl2" | "webgpu";
type SceneBuilder = ReturnType<typeof scene>;

interface VerifyCase {
  readonly id: string;
  readonly build: () => SceneBuilder;
  /** Lights in the scene, for the HUD. */
  readonly note: string;
}

const FRAME_SAMPLES = 120;
/** Room key light: low enough that the floor, walls and most of the ceiling stay under display white (linear output). */
const ROOM_KEY = 7;
/** DDGI is converged when the per-update relative irradiance change stays at or below this for CONVERGED_STREAK frames. */
const CONVERGED_CHANGE = 0.02;
const CONVERGED_STREAK = 10;

interface SceneLightingSample {
  readonly backend?: string;
  readonly bvh?: { readonly triangles: number; readonly state: string; readonly site: string; readonly lastBuildMs: number } | null;
  readonly gpu?: { readonly lastGpuMs: number | null } | null;
  readonly ddgi?: { readonly relativeChange: number; readonly probesPerFrame: number; readonly convergedProbes: number; readonly probes: number } | null;
  readonly lightmaps?: readonly { readonly state: string }[];
}

function sceneLighting(app: AuraApp): SceneLightingSample | null {
  const diagnostics = app.diagnostics() as { readonly renderer?: { readonly runtime?: { readonly sceneLighting?: SceneLightingSample | null } } };
  return diagnostics.renderer?.runtime?.sceneLighting ?? null;
}

/** Per-frame GI instrumentation from the first ready frame. */
function instrument(app: AuraApp) {
  const start = performance.now();
  let streak = 0, streakStart = 0;
  const state = { ddgiConvergedMs: null as number | null, bvhReadyMs: null as number | null, lightmapCompleteMs: null as number | null,
    maxFrameMs: 0, gpuMs: [] as number[], changes: [] as number[], stop: false };
  let last = performance.now();
  const tick = (time: number) => {
    if (state.stop) return;
    state.maxFrameMs = Math.max(state.maxFrameMs, time - last);
    last = time;
    const report = sceneLighting(app);
    const now = performance.now() - start;
    if (state.bvhReadyMs === null && report?.bvh?.state === "ready" && report.bvh.triangles > 0) state.bvhReadyMs = now;
    if (report?.gpu?.lastGpuMs != null) state.gpuMs.push(report.gpu.lastGpuMs);
    const change = report?.ddgi?.relativeChange;
    if (change !== undefined && report?.ddgi && report.ddgi.convergedProbes >= report.ddgi.probes) {
      state.changes.push(change);
      if (change <= CONVERGED_CHANGE) { if (streak === 0) streakStart = now; streak += 1; } else streak = 0;
      if (streak >= CONVERGED_STREAK && state.ddgiConvergedMs === null) state.ddgiConvergedMs = streakStart;
    }
    if (state.lightmapCompleteMs === null && report?.lightmaps?.length && report.lightmaps.every((m) => m.state === "complete")) state.lightmapCompleteMs = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return state;
}

/** A Cornell room with a 1,064,960-triangle sphere (1024 x 520 segments) in it. */
function largeRoom(): SceneBuilder {
  return room()
    .add(primitives.sphere({ name: "dense-sphere", size: 1.2, params: { widthSegments: 1024, heightSegments: 520 }, position: [0, 0.7, 0], material: material.pbr({ color: "#d0a060", roughness: 0.8 }) }))
    .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: ROOM_KEY, distance: 8, castShadow: true }))
    .add(effects.globalIllumination({ model: "ddgi", maxUpdateMs: 2, probeGrid: { probeCount: [6, 4, 6], origin: [-1.8, 0.25, -1.8], spacing: [0.72, 0.85, 0.72] } }));
}

function room(): SceneBuilder {
  // A Cornell-style box: white floor, ceiling and back wall, red left wall, green right wall.
  return scene()
    .camera(camera.perspective({ position: [0, 1.6, 5.2], target: [0, 1.2, 0], fov: 50 }))
    .add(primitives.plane({ name: "floor", size: [4, 4], material: material.pbr({ color: "#d8d8d8", roughness: 0.9 }), receiveShadow: true }))
    .add(primitives.box({ name: "ceiling", size: [4, 0.05, 4], position: [0, 3, 0], material: material.pbr({ color: "#d8d8d8", roughness: 0.9 }) }))
    .add(primitives.box({ name: "back-wall", size: [4, 3, 0.05], position: [0, 1.5, -2], material: material.pbr({ color: "#d8d8d8", roughness: 0.9 }) }))
    .add(primitives.box({ name: "red-wall", size: [0.05, 3, 4], position: [-2, 1.5, 0], material: material.pbr({ color: "#c81e1e", roughness: 0.9 }) }))
    .add(primitives.box({ name: "green-wall", size: [0.05, 3, 4], position: [2, 1.5, 0], material: material.pbr({ color: "#1ea83c", roughness: 0.9 }) }));
}

function manyLights(depthSlices: number): SceneBuilder {
  const street = scene()
    .camera(camera.perspective({ position: [0, 6, 22], target: [0, 0, -10], fov: 55 }))
    .add(primitives.plane({ name: "ground", size: [80, 80], material: material.pbr({ color: "#7a7f88", roughness: 0.7 }) }));
  street.add(lighting.clustered({ maxLights: 1024, depthSlices }));
  const palette = ["#ff6a3d", "#ffd23d", "#3dd6ff", "#a35cff", "#5cff8a", "#ff5ca8"];
  for (let i = 0; i < 512; i += 1) {
    const x = (i % 16) * 3 - 22.5;
    const z = 15 - Math.floor(i / 16) * 2.6;
    street.add(lights.point({ name: `lamp-${i}`, position: [x, 0.6, z], color: palette[i % palette.length]!, intensity: 3, distance: 2.6 }));
  }
  return street;
}

const CASES: readonly VerifyCase[] = [
  { id: "clustered-512", build: () => manyLights(16), note: "512 point lights, lighting.clustered (16 froxel depth slices)" },
  { id: "clustered-512-tiles", build: () => manyLights(1), note: "512 point lights, lighting.clustered({ depthSlices: 1 }): 2D tiles only (speedup baseline)" },
  { id: "ddgi-room", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: ROOM_KEY, distance: 8, castShadow: true }))
      .add(effects.globalIllumination({ model: "ddgi", maxUpdateMs: 2, probeGrid: { probeCount: [6, 4, 6], origin: [-1.8, 0.25, -1.8], spacing: [0.72, 0.85, 0.72] } })),
    note: "Cornell box + effects.globalIllumination({ model: \"ddgi\" }): red/green bleeding onto the white floor and back wall" },
  { id: "ddgi-room-ssgi", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: ROOM_KEY, distance: 8, castShadow: true }))
      .add(effects.globalIllumination({ model: "ssgi" })),
    note: "Cornell box + SSGI (screen-space model), the WebGPU no-skip check" },
  { id: "lightmap-room", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: ROOM_KEY, distance: 8, castShadow: true }))
      .add(lighting.bakeLightMap({ targets: ["floor", "back-wall", "ceiling"], resolution: 128, samples: 64, budgetMs: 8 })),
    note: "Cornell box + lighting.bakeLightMap on floor, back wall and ceiling (baked indirect, dynamic direct)" },
  { id: "radiance-cache-room", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: ROOM_KEY, distance: 8, castShadow: true }))
      .add(lighting.radianceCache({ bounds: { min: [-2.2, -0.2, -2.2], max: [2.2, 3.2, 2.2] }, resolution: 32, bounces: 2, budgetMs: 3 })),
    note: "Cornell box + lighting.radianceCache (32³ world-space cache, 2 bounces)" },
  { id: "voxel-reflections-offscreen", build: () => scene()
      .camera(camera.perspective({ position: [0, 1.2, 2.6], target: [0, 0.2, -2], fov: 50 }))
      .add(primitives.plane({ name: "mirror-floor", size: [8, 8], material: material.pbr({ color: "#202428", roughness: 0.04, metalness: 0.9 }) }))
      // Above the top of the frame: only voxel reflections can show it on the floor. (Behind the camera a flat mirror floor
      // cannot reflect it into view at all.)
      .add(primitives.box({ name: "red-block", size: [1.6, 1.4, 0.4], position: [0, 3.7, -5], material: material.pbr({ color: "#e01818", roughness: 0.6, emissive: "#c01010" }) }))
      .add(primitives.box({ name: "blue-block", size: [0.8, 0.8, 0.8], position: [1.2, 0.4, -1.6], material: material.pbr({ color: "#2050e0", roughness: 0.6 }) }))
      .add(lights.point({ name: "key", position: [0, 3, 1], intensity: 30, distance: 12, castShadow: true }))
      .add(effects.voxelReflections({ bounds: { min: [-4, -0.2, -5.5], max: [4, 4.6, 3.5] }, resolution: 64 })),
    note: "Glossy floor + effects.voxelReflections: off-screen red block (above the frame) reflected via voxels, on-screen blue block via SSR" },
  { id: "voxel-reflections-off", build: () => scene()
      .camera(camera.perspective({ position: [0, 1.2, 2.6], target: [0, 0.2, -2], fov: 50 }))
      .add(primitives.plane({ name: "mirror-floor", size: [8, 8], material: material.pbr({ color: "#202428", roughness: 0.04, metalness: 0.9 }) }))
      .add(primitives.box({ name: "red-block", size: [1.6, 1.4, 0.4], position: [0, 3.7, -5], material: material.pbr({ color: "#e01818", roughness: 0.6, emissive: "#c01010" }) }))
      .add(primitives.box({ name: "blue-block", size: [0.8, 0.8, 0.8], position: [1.2, 0.4, -1.6], material: material.pbr({ color: "#2050e0", roughness: 0.6 }) }))
      .add(lights.point({ name: "key", position: [0, 3, 1], intensity: 30, distance: 12, castShadow: true }))
      .add(effects.screenSpaceReflections()),
    note: "Same scene with SSR only (reference: the off-screen red block is not reflected)" },
  { id: "ddgi-large-scene", build: largeRoom,
    note: "Cornell box + a 1,064,960-triangle sphere + DDGI: every triangle traced (worker BVH build, WebGPU compute)" },
  { id: "room-direct", build: () => room().add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: ROOM_KEY, distance: 8, castShadow: true })), note: "Cornell box, direct light only (GI reference: no bleeding)" }
];

function readBackend(): Backend {
  const value = new URLSearchParams(location.search).get("backend");
  return value === "webgpu" ? "webgpu" : "webgl2";
}

function waitForReady(): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const state = document.body.dataset.aura3dReady;
      if (state === "true") { observer.disconnect(); resolve(); }
      else if (state === "error") { observer.disconnect(); reject(new Error("route error")); }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-aura3d-ready"] });
    check();
  });
}

function sampleFrames(count: number): Promise<number[]> {
  return new Promise((resolve) => {
    const intervals: number[] = [];
    let last = performance.now();
    const tick = (now: number) => {
      intervals.push(now - last);
      last = now;
      if (intervals.length >= count) resolve(intervals);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

async function main(): Promise<void> {
  const hud = document.querySelector<HTMLElement>("#hud")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
  const id = new URLSearchParams(location.search).get("case") ?? CASES[0]!.id;
  const backend = readBackend();
  const entry = CASES.find((candidate) => candidate.id === id);
  if (!entry) {
    hud.textContent = `unknown case ${id}; cases: ${CASES.map((c) => c.id).join(", ")}`;
    document.body.dataset.giVerify = "error";
    return;
  }
  hud.textContent = `${entry.id} (${backend})\n${entry.note}`;
  const app: AuraApp = createAuraApp(canvas, {
    scene: entry.build(),
    // Linear output: the colour-bleeding ratios in cases-gi-reflections.json are read off the pixels.
    output: { toneMapping: "linear" },
    renderer: { backend, allowFallback: false }
  });
  try {
    await waitForReady();
    const gi = instrument(app);
    // Let progressive systems (probe updates, bakes, the large scene's worker BVH build) converge before timing.
    await sampleFrames(entry.id.startsWith("lightmap") ? 600 : entry.id === "ddgi-large-scene" ? 600 : 60);
    const intervals = await sampleFrames(FRAME_SAMPLES);
    gi.stop = true;
    const diagnostics = app.diagnostics() as { readonly warnings?: readonly string[]; readonly renderer?: { readonly backend?: string } };
    const report = sceneLighting(app);
    const result = {
      case: entry.id,
      backend,
      medianFrameMs: percentile(intervals, 0.5),
      p95FrameMs: percentile(intervals, 0.95),
      giBackend: report?.backend ?? null,
      ddgiConvergedMs: gi.ddgiConvergedMs,
      bvhReadyMs: gi.bvhReadyMs,
      ddgiConvergedAfterBvhMs: gi.ddgiConvergedMs !== null && gi.bvhReadyMs !== null ? gi.ddgiConvergedMs - gi.bvhReadyMs : null,
      maxFrameMs: gi.maxFrameMs,
      ddgiFinalChange: gi.changes.at(-1) ?? null,
      lightmapCompleteMs: gi.lightmapCompleteMs,
      gpuMsMedian: gi.gpuMs.length ? percentile(gi.gpuMs, 0.5) : null,
      sceneLighting: report,
      warnings: (diagnostics.warnings ?? []).filter((w) => /CLUSTER|DDGI|GI_|LIGHTMAP|RADIANCE|VOXEL|SSR/.test(w))
    };
    (window as unknown as { __GI_VERIFY__?: unknown }).__GI_VERIFY__ = result;
    hud.textContent = `${entry.id} (${backend})\n${entry.note}\nmedian ${result.medianFrameMs.toFixed(2)} ms, p95 ${result.p95FrameMs.toFixed(2)} ms, GI ${result.giBackend ?? "none"}${result.ddgiConvergedMs !== null ? `, DDGI converged at ${result.ddgiConvergedMs.toFixed(0)} ms` : ""}`;
    document.body.dataset.giVerify = "done";
  } catch (error) {
    hud.textContent = `${entry.id} failed: ${String(error)}`;
    document.body.dataset.giVerify = "error";
  }
}

void main();

