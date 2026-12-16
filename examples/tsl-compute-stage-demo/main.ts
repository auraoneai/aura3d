/**
 * Aura3D 6.1.3 flagship example:
 *   - `defineStage` externally-clocked stage with 6.1.3 universal opt-out defaults (TAA + SSR + GTAO + PCSS + bloom + grade)
 *   - Glossy obsidian calibration floor with paired GLSL + WGSL `#include <a3d_ssr>` per-pixel SSR material guides
 *   - `tsl.compute` producer + atomic workgroup histogram consumer dispatched via `app.compute.dispatchIndirect`
 *   - Deterministic WebGL2 compute refusal reporting (no silent zeroes) when WebGPU is unavailable
 */
import {
  defineStage,
  material,
  tsl,
  type AuraComputeBuffer,
  type AuraComputePipeline,
  type MountedStage
} from "@aura3d/engine";

const FLOOR_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const FLOOR_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec2 cell = floor(vWorld.xz * 0.75);
  float checker = mod(cell.x + cell.y, 2.0);
  vec2 f = abs(fract(vWorld.xz * 0.75) - 0.5);
  float seam = smoothstep(0.45, 0.495, max(f.x, f.y));
  float rough = mix(mix(0.08, 0.24, checker), 0.58, seam);
  vec3 base = mix(vec3(0.025, 0.032, 0.048), vec3(0.048, 0.058, 0.082), checker);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 col = base * (0.7 + 0.3 * max(N.y, 0.0)) + vec3(0.08, 0.22, 0.36) * fres * (1.0 - rough) + vec3(0.06, 0.28, 0.42) * seam * 0.35;
  a3dWriteSsrMaterial(N, vWorld, rough, 0.0, vec3(0.04));
  outColor = vec4(col, 1.0);
}`;

const FLOOR_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn a3dRasterPosition(p: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(p.x, p.y, (p.z + p.w) * 0.5, p.w);
}
fn a3dMat3Mul(m: mat4x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return (m * vec4<f32>(v, 0.0)).xyz;
}
struct FloorVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FloorVarying {
  var out: FloorVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`;

const FLOOR_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_ssr>
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let cell = floor(vWorld.xz * 0.75);
  let sum = cell.x + cell.y;
  let checker = sum - 2.0 * floor(sum * 0.5);
  let f = abs(fract(vWorld.xz * 0.75) - vec2<f32>(0.5));
  let seam = smoothstep(0.45, 0.495, max(f.x, f.y));
  let rough = mix(mix(0.08, 0.24, checker), 0.58, seam);
  let base = mix(vec3<f32>(0.025, 0.032, 0.048), vec3<f32>(0.048, 0.058, 0.082), checker);
  let fres = pow(max(1.0 - max(dot(N, V), 0.0), 1e-6), 4.0);
  let col = base * (0.7 + 0.3 * max(N.y, 0.0)) + vec3<f32>(0.08, 0.22, 0.36) * fres * (1.0 - rough) + vec3<f32>(0.06, 0.28, 0.42) * seam * 0.35;
  a3dWriteSsrMaterialPbr(N, vWorld, rough, 0.0, vec3<f32>(0.04));
  return vec4<f32>(col, 1.0);
}`;

function glossySsrFloorMaterial() {
  return material.custom({
    glsl: { vertex: FLOOR_VERTEX_GLSL, fragment: FLOOR_FRAGMENT_GLSL },
    wgsl: { vertex: FLOOR_VERTEX_WGSL, fragment: FLOOR_FRAGMENT_WGSL }
  });
}

/** Producer TSL compute graph: populates indirect dispatch args `[4, 1, 1]` at u32 offsets `[1, 2, 3]` (byte offset 4). */
function buildIndirectArgsGraph() {
  return tsl.compute({
    workgroupSize: [1, 1, 1],
    resources: [tsl.storage("args", "u32")],
    nodes: [
      { op: "constant", id: "i1", type: "u32", value: 1 },
      { op: "constant", id: "i2", type: "u32", value: 2 },
      { op: "constant", id: "i3", type: "u32", value: 3 },
      { op: "constant", id: "groupsX", type: "u32", value: 4 },
      { op: "constant", id: "one", type: "u32", value: 1 }
    ],
    statements: [
      tsl.storageStore("args", "i1", "groupsX"),
      tsl.storageStore("args", "i2", "one"),
      tsl.storageStore("args", "i3", "one")
    ]
  });
}

/** Consumer TSL compute graph: 4-bin atomic workgroup histogram reduced across 64 samples (4 x 16 lanes). */
function buildHistogramGraph() {
  return tsl.compute({
    workgroupSize: [16, 1, 1],
    resources: [
      tsl.storage("data", "u32", "read"),
      tsl.storage("bins", "u32"),
      tsl.workgroupArray("counts", "u32", 4)
    ],
    nodes: [
      { op: "input", id: "gid", name: "globalInvocationId", type: "uvec3" },
      { op: "input", id: "lid", name: "localInvocationId", type: "uvec3" },
      { op: "swizzle", id: "index", components: "x", type: "u32", inputs: ["gid"] },
      { op: "swizzle", id: "lane", components: "x", type: "u32", inputs: ["lid"] },
      { op: "constant", id: "one", type: "u32", value: 1 },
      { op: "constant", id: "four", type: "u32", value: 4 },
      { op: "less", id: "writer", type: "bool", inputs: ["lane", "four"] },
      tsl.storageLoad("bin", "u32", "data", "index"),
      tsl.atomicResult("count")
    ],
    statements: [
      tsl.atomicAdd("counts", "bin", "one"),
      tsl.workgroupBarrier(),
      {
        op: "if",
        condition: "writer",
        then: [
          tsl.atomicLoad("counts", "lane", "count"),
          tsl.atomicAdd("bins", "lane", "count")
        ]
      }
    ]
  });
}

interface ComputeRig {
  readonly run: (seedOffset: number) => Promise<readonly number[]>;
  readonly dispose: () => void;
}

function createComputeRig(stage: MountedStage): ComputeRig {
  const { app } = stage;
  const producerPipeline: AuraComputePipeline = app.compute.pipeline({
    label: "tsl-stage-indirect-args",
    graph: buildIndirectArgsGraph()
  });
  const consumerPipeline: AuraComputePipeline = app.compute.pipeline({
    label: "tsl-stage-histogram",
    graph: buildHistogramGraph()
  });
  const indirectArgs: AuraComputeBuffer = app.compute.buffer({ size: 16, indirect: true, label: "indirect-args" });
  const inputBuffer: AuraComputeBuffer = app.compute.buffer({ size: 64 * 4, label: "histogram-input" });
  const binsBuffer: AuraComputeBuffer = app.compute.buffer({ size: 4 * 4, label: "histogram-bins" });

  return {
    async run(seedOffset: number): Promise<readonly number[]> {
      const samples = Uint32Array.from({ length: 64 }, (_, i) => ((i * i + seedOffset * 5 + (i >> 2)) % 11) % 4);
      inputBuffer.write(samples);
      binsBuffer.write(new Uint32Array(4));

      // 1. Producer writes GPU workgroup dimensions [4, 1, 1] at byte offset 4.
      producerPipeline.bindGraph({ args: indirectArgs }).dispatch([1]);

      // 2. Consumer executes via GPU-driven `app.compute.dispatchIndirect` with zero CPU count readback.
      const dispatchIndirect = app.compute.dispatchIndirect;
      if (!dispatchIndirect) throw new Error("app.compute.dispatchIndirect is unavailable");
      const receipt = dispatchIndirect({
        pipeline: consumerPipeline,
        graphBindings: { data: inputBuffer, bins: binsBuffer },
        indirect: { buffer: indirectArgs, offset: 4 }
      });
      await receipt.completion;
      return Array.from(new Uint32Array(await binsBuffer.read()));
    },
    dispose(): void {
      indirectArgs.dispose();
      inputBuffer.dispose();
      binsBuffer.dispose();
      producerPipeline.dispose();
      consumerPipeline.dispose();
    }
  };
}

const mountStage = defineStage({
  background: "#0c1220",
  quality: "auto",
  pixelRatio: { max: 2 },
  ambient: 0.45,
  directional: {
    position: [6, 9, 5],
    target: [0, 0.8, 0],
    intensity: 2.6,
    color: "#fff2dc",
    shadow: true
  },
  camera: {
    position: [0, 3.6, 8.8],
    target: [0, 1.0, 0],
    fov: 46
  },
  objects: {
    floor: {
      shape: "plane",
      size: [18, 18],
      position: [0, 0, 0],
      rotation: [-Math.PI / 2, 0, 0],
      receiveShadow: true,
      castShadow: false,
      material: glossySsrFloorMaterial()
    },
    core: {
      shape: "torus",
      size: [0.95, 0.28],
      position: [0, 1.55, 0],
      spin: [0.32, 0.65, 0.14],
      castShadow: true,
      receiveShadow: true,
      material: material.metal({ color: "#e4edf8", roughness: 0.12, metalness: 0.96 })
    },
    "pillar-0": {
      shape: "box",
      size: [0.72, 1.0, 0.72],
      position: [-3.0, 0.5, -1.6],
      castShadow: true,
      receiveShadow: true,
      material: material.clearcoat({ color: "#39d0ff", roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06 })
    },
    "pillar-1": {
      shape: "box",
      size: [0.72, 1.0, 0.72],
      position: [-1.0, 0.5, -2.4],
      castShadow: true,
      receiveShadow: true,
      material: material.clearcoat({ color: "#6df0c2", roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06 })
    },
    "pillar-2": {
      shape: "box",
      size: [0.72, 1.0, 0.72],
      position: [1.0, 0.5, -2.4],
      castShadow: true,
      receiveShadow: true,
      material: material.clearcoat({ color: "#ffb84d", roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06 })
    },
    "pillar-3": {
      shape: "box",
      size: [0.72, 1.0, 0.72],
      position: [3.0, 0.5, -1.6],
      castShadow: true,
      receiveShadow: true,
      material: material.clearcoat({ color: "#ff5c93", roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06 })
    }
  }
});

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const statBackend = document.getElementById("stat-backend")!;
const statDefaults = document.getElementById("stat-defaults")!;
const statBins = document.getElementById("stat-bins")!;
const btnToggle = document.getElementById("btn-toggle") as HTMLButtonElement;
const btnStep = document.getElementById("btn-step") as HTMLButtonElement;
const btnDispatch = document.getElementById("btn-dispatch") as HTMLButtonElement;

function applyHistogramToPillars(stage: MountedStage, bins: readonly number[]): void {
  const maxBin = Math.max(1, ...bins);
  for (let i = 0; i < 4; i++) {
    const count = bins[i] ?? 0;
    const height = 0.45 + (count / maxBin) * 2.4;
    const node = stage.app.nodes.get(`pillar-${i}`);
    if (!node) continue;
    const [x, , z] = node.position;
    node.setScale([1, height, 1]);
    node.setPosition(x, height * 0.5, z);
  }
}

async function boot(): Promise<void> {
  const stage = await mountStage(canvas);
  const { app } = stage;
  let computeRig: ComputeRig | null = null;
  let lastBins: readonly number[] = [];
  let computeError: string | null = null;
  let dispatchCount = 0;
  let playing = true;
  let rafId = 0;
  let lastWall = performance.now();
  let disposed = false;

  const updateHud = () => {
    statBackend.textContent = app.backend;
    const diag = app.diagnostics() as { visualDefaults?: Record<string, unknown> };
    const vd = diag.visualDefaults;
    const aa = vd?.antiAlias !== undefined ? String(vd.antiAlias) : "default";
    const ssr = vd?.screenSpaceReflections === false ? "off" : "on";
    statDefaults.textContent = `AA:${aa} · SSR:${ssr}`;
    statBins.textContent = computeError
      ? computeError
      : lastBins.length > 0
        ? `[${lastBins.join(", ")}] (run #${dispatchCount})`
        : "ready";
  };

  const runComputePass = async () => {
    if (disposed) return;
    try {
      if (!computeRig) computeRig = createComputeRig(stage);
      dispatchCount += 1;
      lastBins = await computeRig.run(dispatchCount);
      computeError = null;
      applyHistogramToPillars(stage, lastBins);
    } catch (error) {
      // Explicit refusal on WebGL2 (`compute-requires-webgpu`), never silent zeroes.
      computeError = error instanceof Error ? error.message : String(error);
    }
    updateHud();
    if (!disposed) stage.frame(0);
  };

  await runComputePass();

  const tick = (now: number) => {
    if (disposed) return;
    const dt = Math.min(0.05, Math.max(0, (now - lastWall) / 1000));
    lastWall = now;
    if (playing) stage.frame(dt);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  btnToggle.addEventListener("click", () => {
    playing = !playing;
    btnToggle.textContent = playing ? "Pause" : "Play";
    lastWall = performance.now();
  });
  btnStep.addEventListener("click", () => {
    if (disposed) return;
    stage.frame(0.25);
  });
  btnDispatch.addEventListener("click", () => {
    void runComputePass();
  });

  const cleanup = async () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(rafId);
    computeRig?.dispose();
    computeRig = null;
    await stage.dispose();
  };
  window.addEventListener("pagehide", () => { void cleanup(); });

  (window as unknown as Record<string, unknown>).__TSL_COMPUTE_STAGE_DEMO__ = {
    get backend() { return app.backend; },
    get bins() { return lastBins; },
    get computeError() { return computeError; },
    get diagnostics() { return app.diagnostics(); },
    runComputePass,
    step: (dt = 1 / 60) => { if (!disposed) stage.frame(dt); },
    dispose: cleanup
  };
  document.body.dataset.aura3dReady = "true";
}

void boot();
