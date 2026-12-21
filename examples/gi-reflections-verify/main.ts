/**
 * GPU verification route for the gi-reflections lane (gap rows 7, 8, 9).
 *
 *   ?case=<id>&backend=webgl2|webgpu
 *
 * The app sets `data-aura3d-ready="true"` on <body> after its first complete frame. This page then
 * measures `FRAME_SAMPLES` animation-frame intervals and publishes `window.__GI_VERIFY__` (case id,
 * backend, median and p95 frame interval in ms, the app's lighting/scene warnings) and sets
 * `data-gi-verify="done"` on <body>. Capture the canvas after `data-gi-verify="done"`.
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
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: 25, distance: 8, castShadow: true }))
      .add(effects.globalIllumination({ model: "ddgi", maxUpdateMs: 2, probeGrid: { probeCount: [6, 4, 6], origin: [-1.8, 0.25, -1.8], spacing: [0.72, 0.85, 0.72] } })),
    note: "Cornell box + effects.globalIllumination({ model: \"ddgi\" }): red/green bleeding onto the white floor and back wall" },
  { id: "ddgi-room-ssgi", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: 25, distance: 8, castShadow: true }))
      .add(effects.globalIllumination({ model: "ssgi" })),
    note: "Cornell box + SSGI (screen-space model), the WebGPU no-skip check" },
  { id: "lightmap-room", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: 25, distance: 8, castShadow: true }))
      .add(lighting.bakeLightMap({ targets: ["floor", "back-wall", "ceiling"], resolution: 128, samples: 64, budgetMs: 8 })),
    note: "Cornell box + lighting.bakeLightMap on floor, back wall and ceiling (baked indirect, dynamic direct)" },
  { id: "radiance-cache-room", build: () => room()
      .add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: 25, distance: 8, castShadow: true }))
      .add(lighting.radianceCache({ bounds: { min: [-2.2, -0.2, -2.2], max: [2.2, 3.2, 2.2] }, resolution: 32, bounces: 2, budgetMs: 3 })),
    note: "Cornell box + lighting.radianceCache (32³ world-space cache, 2 bounces)" },
  { id: "voxel-reflections-offscreen", build: () => scene()
      .camera(camera.perspective({ position: [0, 1.2, 2.6], target: [0, 0.2, -2], fov: 50 }))
      .add(primitives.plane({ name: "mirror-floor", size: [8, 8], material: material.pbr({ color: "#202428", roughness: 0.04, metalness: 0.9 }) }))
      // Behind the camera (off screen): only voxel reflections can show it on the floor.
      .add(primitives.box({ name: "red-block", size: [1.2, 1.2, 0.4], position: [0, 0.6, 3.6], material: material.pbr({ color: "#e01818", roughness: 0.6, emissive: "#600000" }) }))
      .add(primitives.box({ name: "blue-block", size: [0.8, 0.8, 0.8], position: [1.2, 0.4, -1.6], material: material.pbr({ color: "#2050e0", roughness: 0.6 }) }))
      .add(lights.point({ name: "key", position: [0, 3, 1], intensity: 30, distance: 12, castShadow: true }))
      .add(effects.voxelReflections({ bounds: { min: [-4, -0.2, -4], max: [4, 3, 4.5] }, resolution: 64 })),
    note: "Glossy floor + effects.voxelReflections: off-screen red block (behind the camera) reflected via voxels, on-screen blue block via SSR" },
  { id: "voxel-reflections-off", build: () => scene()
      .camera(camera.perspective({ position: [0, 1.2, 2.6], target: [0, 0.2, -2], fov: 50 }))
      .add(primitives.plane({ name: "mirror-floor", size: [8, 8], material: material.pbr({ color: "#202428", roughness: 0.04, metalness: 0.9 }) }))
      .add(primitives.box({ name: "red-block", size: [1.2, 1.2, 0.4], position: [0, 0.6, 3.6], material: material.pbr({ color: "#e01818", roughness: 0.6, emissive: "#600000" }) }))
      .add(primitives.box({ name: "blue-block", size: [0.8, 0.8, 0.8], position: [1.2, 0.4, -1.6], material: material.pbr({ color: "#2050e0", roughness: 0.6 }) }))
      .add(lights.point({ name: "key", position: [0, 3, 1], intensity: 30, distance: 12, castShadow: true }))
      .add(effects.screenSpaceReflections()),
    note: "Same scene with SSR only (reference: the off-screen red block is not reflected)" },
  { id: "room-direct", build: () => room().add(lights.point({ name: "key", position: [0, 2.6, 0.5], intensity: 25, distance: 8, castShadow: true })), note: "Cornell box, direct light only (GI reference: no bleeding)" }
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
    renderer: { backend, allowFallback: false }
  });
  try {
    await waitForReady();
    // Let progressive systems (probe updates, bakes) converge before timing; lightmap bakes need longer.
    await sampleFrames(entry.id.startsWith("lightmap") ? 600 : 60);
    const intervals = await sampleFrames(FRAME_SAMPLES);
    const diagnostics = app.diagnostics() as { readonly warnings?: readonly string[]; readonly renderer?: { readonly backend?: string } };
    const result = {
      case: entry.id,
      backend,
      medianFrameMs: percentile(intervals, 0.5),
      p95FrameMs: percentile(intervals, 0.95),
      warnings: (diagnostics.warnings ?? []).filter((w) => /CLUSTER|DDGI|GI_|LIGHTMAP|RADIANCE|VOXEL|SSR/.test(w))
    };
    (window as unknown as { __GI_VERIFY__?: unknown }).__GI_VERIFY__ = result;
    hud.textContent = `${entry.id} (${backend})\n${entry.note}\nmedian ${result.medianFrameMs.toFixed(2)} ms, p95 ${result.p95FrameMs.toFixed(2)} ms`;
    document.body.dataset.giVerify = "done";
  } catch (error) {
    hud.textContent = `${entry.id} failed: ${String(error)}`;
    document.body.dataset.giVerify = "error";
  }
}

void main();

