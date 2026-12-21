/**
 * GPU verification route for the effect-node gap lane (audit rows 1, 2, 3, 4, 5, 32).
 *
 * `?case=<id>&backend=webgl2|webgpu`. Every case is a plain scene: the effect node is added with `scene.add(...)` and
 * nothing is mounted by hand (no `app.post.addPostPass`, no manual `step`). After the case's settle time the page sets
 * `data-aura3d-ready="true"` on <body> and publishes `window.__AURA_EFFECTS_VERIFY__` with the app backend and the
 * effect diagnostics (codes such as GPU_PARTICLES_CPU_FALLBACK, EFFECT_NO_CONSUMER). The one exception,
 * `gpu-particles-explicit-target`, drives the low-level renderer into an explicit depthless render target (see
 * `explicitTargetCase`), because the app always renders into its own depth-carrying targets.
 */
import {
  camera,
  createAuraApp,
  decals,
  effects,
  group,
  lights,
  material,
  primitives,
  renderer,
  scene,
  texture,
  world,
  type AuraApp,
  type AuraSceneBuilder
} from "@aura3d/engine";
import { resolveQrFlags } from "@aura3d/engine";
import { Geometry, Renderer, UnlitMaterial, createRenderTarget, readRenderTargetPixels } from "@aura3d/engine/renderer";
import { GpuComputeParticleRunner, GpuComputeParticleSystem, Texture, type RenderItem } from "@aura3d/rendering";
import type { ParticleBatchHandle, ParticleRenderHook } from "@aura3d/rendering/contracts";
import { setRendererQrFlags } from "@aura3d/rendering/lanes";

type Backend = "webgl2" | "webgpu";

const params = new URLSearchParams(location.search);
const caseId = params.get("case") ?? "decal-node";
const backend: Backend = params.get("backend") === "webgpu" ? "webgpu" : "webgl2";
const status = document.getElementById("status")!;
const stage = document.getElementById("stage")!;

/** A 64×64 sRGB checker "scorch" texture so decals are recognisable without assets. */
function checkerTexture(a: [number, number, number], b: [number, number, number]) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const o = (y * size + x) * 4;
      const c = ((x >> 3) + (y >> 3)) % 2 === 0 ? a : b;
      const r = Math.hypot(x - 31.5, y - 31.5) / 32;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2];
      data[o + 3] = Math.round(255 * Math.max(0, Math.min(1, (1 - r) * 3)));
    }
  }
  return texture.data({ width: size, height: size, data, colorSpace: "srgb" });
}

function baseStage(): AuraSceneBuilder {
  return scene()
    .camera(camera.perspective({ position: [0, 3.2, 6.5], target: [0, 0.6, 0], fov: 45 }))
    .add(lights.directional({ name: "key", position: [4, 6, 3], target: [0, 0, 0], intensity: 2.2 }))
    .add(lights.ambient({ name: "fill", intensity: 0.35 }))
    .add(primitives.plane({ name: "floor", size: [12, 12], material: material.pbr({ color: "#6b7280", roughness: 0.8 }) }));
}

interface Case {
  readonly settleSeconds: number;
  build(): AuraSceneBuilder;
  after?(app: AuraApp): void;
}

const AUDIO_FRAGMENT = /* glsl */ `
uniform vec4 audioBands;
uniform vec4 audioLevel;
out vec4 outColor;
void main() {
  float pulse = clamp(audioBands.y * 1.5 + audioLevel.z, 0.0, 1.0);
  outColor = vec4(mix(vec3(0.05, 0.08, 0.2), vec3(1.0, 0.25, 0.1), pulse), 1.0);
}`;

const AUDIO_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> @builtin(position) vec4<f32> {
  // Clip z from WebGL's [-w, w] to WebGPU's [0, w].
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  return vec4<f32>(clip.xy, (clip.z + clip.w) * 0.5, clip.w);
}`;
const AUDIO_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main() -> @location(0) vec4<f32> {
  let pulse = clamp(aura.u_audioBands.y * 1.5 + aura.u_audioLevel.z, 0.0, 1.0);
  return vec4<f32>(mix(vec3<f32>(0.05, 0.08, 0.2), vec3<f32>(1.0, 0.25, 0.1), pulse), 1.0);
}`;

const CASES: Record<string, Case> = {
  // Row 1: effects.decal(spec) as a scene node.
  "decal-node": {
    settleSeconds: 0.5,
    build: () => baseStage()
      .add(effects.decal({ texture: checkerTexture([230, 40, 30], [250, 220, 40]), position: [0, 0, 0], normal: [0, 1, 0], size: [2.4, 2.4, 0.4], opacity: 1 }))
  },
  // Row 1: decals.gpuPool().toNode() with three pooled decals.
  "decal-pool-node": {
    settleSeconds: 0.5,
    build: () => {
      const pool = decals.gpuPool(32);
      const tex = checkerTexture([30, 200, 90], [20, 40, 220]);
      for (const x of [-2.2, 0, 2.2]) pool.add({ texture: tex, position: [x, 0, 0.5], normal: [0, 1, 0], size: [1.6, 1.6, 0.4] });
      return baseStage().add(pool.toNode("pool"));
    }
  },
  // Row 2: compute particles (sparks preset) colliding with the floor.
  "gpu-particles": {
    settleSeconds: 1.5,
    build: () => baseStage()
      .add(primitives.box({ name: "block", size: [1, 1, 1], material: material.pbr({ color: "#94a3b8" }) }).position(1.6, 0.5, 0))
      .add(effects.gpuParticles({ preset: "sparks", count: 4096, origin: [0, 0, 0], depthCollision: { bounce: 0.6, groundY: 0 } }).position(0, 1.6, 0))
  },
  // Row 3: a procedural pixel-art VFX flipbook.
  "pixel-vfx": {
    settleSeconds: 0.6,
    build: () => baseStage()
      .add(effects.pixelVfx("explosion-fireball", { worldSize: 2.5 }).position(0, 1.4, 0))
  },
  // Row 4: audio-reactive node driving a custom material from a synthetic 120 bpm kick (offline source).
  "audio-reactive": {
    settleSeconds: 1.0,
    build: () => {
      const audio = effects.audioReactive({ source: "offline", bind: { nodes: ["orb"] } });
      const sr = 44100;
      let t = 0;
      setInterval(() => {
        const n = audio.analyzer.fftSize;
        const pcm = new Float32Array(n);
        for (let i = 0; i < n; i += 1) {
          const time = t + i / sr;
          const beat = time % 0.5;
          pcm[i] = 0.95 * Math.exp(-beat / 0.09) * Math.sin(2 * Math.PI * 65 * beat);
        }
        t += n / sr;
        audio.feedPcm(pcm, t);
      }, 1000 * 1024 / sr);
      return baseStage()
        .add(primitives.sphere({ name: "orb", size: 1.4, material: material.custom({ glsl: { fragment: AUDIO_FRAGMENT }, wgsl: { vertex: AUDIO_VERTEX_WGSL, fragment: AUDIO_FRAGMENT_WGSL }, uniforms: { audioBands: { type: "vec4", value: [0, 0, 0, 0] }, audioLevel: { type: "vec4", value: [0, 0, 0, 0] } } }) }).position(0, 1, 0).runtime({ id: "orb" }))
        .add(audio);
    }
  },
  // Row 5: upscaler node (auto-mounted post pass).
  "upscaler-node": {
    settleSeconds: 0.6,
    build: () => baseStage()
      .add(primitives.box({ name: "block", size: [1.2, 1.2, 1.2], material: material.pbr({ color: "#f97316" }) }).position(0, 0.6, 0))
      .add(renderer.upscaler({ mode: "fsr1", scale: 0.75, sharpness: 0.6 }))
  },
  // Row 5: denoiser node (auto-mounted post pass).
  "ffx-denoise-node": {
    settleSeconds: 0.6,
    build: () => baseStage()
      .add(primitives.box({ name: "block", size: [1.2, 1.2, 1.2], material: material.pbr({ color: "#22c55e" }) }).position(0, 0.6, 0))
      .add(effects.ffxDenoise({ shadows: true, reflections: true }))
  },
  // Row 32: underwater camera (water surface above the camera) — absorption + caustics + Snell's window.
  "underwater-node": {
    settleSeconds: 0.8,
    build: () => baseStage()
      .camera(camera.perspective({ position: [0, 1.2, 6], target: [0, 1.2, 0], fov: 55 }))
      .add(primitives.box({ name: "block", size: [1.2, 1.2, 1.2], material: material.pbr({ color: "#f8fafc" }) }).position(0, 0.6, 0))
      .add(primitives.box({ name: "far-block", size: [1.2, 1.2, 1.2], material: material.pbr({ color: "#f8fafc" }) }).position(-2, 0.6, -10))
      .add(effects.underwater({ waterHeight: 4 }))
  },
  // Row 32: mesh paint overlay node on a box after three splats.
  "mesh-paint-node": {
    settleSeconds: 0.5,
    build: () => {
      const target = primitives.box({ name: "crate", size: [2, 2, 2], material: material.pbr({ color: "#d6d3d1" }) }).position(0, 1, 0);
      const paint = effects.meshPaint(target, { resolution: 512 });
      paint.splat([0, 2, 0], [0, 1, 0], { kind: "paint", radius: 0.45, color: "#ef4444" });
      paint.splat([0, 1.2, 1], [0, 0, 1], { kind: "paint", radius: 0.5, color: "#2563eb" });
      paint.splat([1, 0.8, 0], [1, 0, 0], { kind: "burn", radius: 0.5 });
      return baseStage().add(target).add(paint.toNode());
    }
  },
  // Follow-up (a): the paint overlay follows a spinning, scaling target (rotation + scale + parent group).
  "meshpaint-rotated": {
    settleSeconds: 1.2,
    build: () => {
      const target = primitives.box({ name: "crate", size: [2, 1.2, 1.2], material: material.pbr({ color: "#d6d3d1" }) }).runtime({ id: "crate" });
      const paint = effects.meshPaint(target, { resolution: 512 });
      paint.splat([0, 0.6, 0], [0, 1, 0], { kind: "paint", radius: 0.5, color: "#ef4444" });
      paint.splat([0, 0, 0.6], [0, 0, 1], { kind: "paint", radius: 0.45, color: "#2563eb" });
      paint.splat([1, 0, 0], [1, 0, 0], { kind: "paint", radius: 0.45, color: "#facc15" });
      return baseStage()
        .add(group("rig", [target], { position: [0, 1.2, 0], rotation: [0, 0.3, 0] }).runtime({ id: "rig" }))
        .add(paint.toNode({ name: "paint" }));
    },
    after(app) {
      const crate = app.nodes.get("crate");
      const rig = app.nodes.get("rig");
      app.onFrame(({ time }) => {
        crate?.setRotation(0.6 * Math.sin(time * 1.3), time * 2.4, 0.25 * Math.cos(time));
        crate?.setScale([1 + 0.25 * Math.sin(time * 1.7), 1, 1 + 0.15 * Math.cos(time * 2.1)]);
        rig?.setPosition(Math.sin(time * 0.8) * 0.8, 1.2, 0);
      });
    }
  },
  // Follow-up (b): depth collision reads this frame's depth while the camera sweeps fast.
  "gpu-particles-depth-current": {
    settleSeconds: 2.0,
    build: () => baseStage()
      .add(primitives.box({ name: "shelf", size: [3.2, 0.2, 2], material: material.pbr({ color: "#94a3b8" }) }).position(0, 1.1, 0))
      .add(effects.gpuParticles({ preset: "sparks", count: 16384, origin: [0, 0, 0], depthCollision: { bounce: 0.35, groundY: -10 } }).position(0, 3.2, 0)),
    after(app) {
      const camera = (app as unknown as { camera?: { setPose?(p: { position: readonly number[]; target: readonly number[] }, o?: { cut?: boolean }): void } }).camera;
      app.onFrame(({ time }) => {
        const a = time * 3.2;
        camera?.setPose?.({ position: [Math.sin(a) * 6.5, 1.3 + Math.sin(time * 2.3) * 0.6, Math.cos(a) * 6.5], target: [0, 1.1, 0] }, { cut: true });
      });
    }
  },
  // Follow-up (c): 65536 particles on WebGL2 through transform feedback (same count as WebGPU).
  "gpu-particles-65k-webgl2": {
    settleSeconds: 1.5,
    build: () => baseStage()
      .add(effects.gpuParticles({ preset: "magic", count: 65536, origin: [0, 0, 0], depthCollision: { bounce: 0.5, groundY: 0 } }).position(0, 1.5, 0))
  },
  // Row 32: world.lightning alias of effects.lightning.
  "lightning-node": {
    settleSeconds: 0.4,
    build: () => baseStage().add(world.lightning({ from: [0, 6, -1], to: [0.4, 0, 0], seed: 7, groundDecal: true }))
  }
};


/* ---------------- gpu-particles-explicit-target (low-level renderer, depthless offscreen target) ---------------- */

function lookAt(eye: readonly number[], target: readonly number[]): Float32Array {
  const fx = eye[0]! - target[0]!, fy = eye[1]! - target[1]!, fz = eye[2]! - target[2]!;
  const fl = Math.hypot(fx, fy, fz); const z = [fx / fl, fy / fl, fz / fl];
  const xr = [z[2]!, 0, -z[0]!]; const xl = Math.hypot(xr[0]!, xr[2]!) || 1; const x = [xr[0]! / xl, 0, xr[2]! / xl];
  const y = [z[1]! * x[2]! - z[2]! * x[1]!, z[2]! * x[0]! - z[0]! * x[2]!, z[0]! * x[1]! - z[1]! * x[0]!];
  const dot = (a: number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  return new Float32Array([x[0]!, y[0]!, z[0]!, 0, x[1]!, y[1]!, z[1]!, 0, x[2]!, y[2]!, z[2]!, 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}

function perspective(fovYRadians: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRadians / 2);
  // WebGL clip range; the renderer remaps it to the device's depth convention.
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
}

function trs(t: readonly number[], s: readonly number[]): Float32Array {
  return new Float32Array([s[0]!, 0, 0, 0, 0, s[1]!, 0, 0, 0, 0, s[2]!, 0, t[0]!, t[1]!, t[2]!, 1]);
}

/**
 * `effects.gpuParticles` depth collision on a frame rendered into an explicit offscreen render target that has NO
 * depth attachment, on the core-output-off route (the renderer draws straight into the caller's target, so the frame
 * publishes no aura.scene.depth.copy). The particle pass draws the depth prepass of the opaque items (floor + shelf)
 * into its internal depth texture before the compute / transform-feedback step, so the sparks rest on the shelf
 * (y = 1.2) instead of falling to the far-away groundY plane (y = -10). The target is read back and shown on a 2D canvas.
 */
async function explicitTargetCase(): Promise<void> {
  const flags = resolveQrFlags({ options: { A3D_QR_CORE_OUTPUT: false }, url: location.href });
  setRendererQrFlags(flags);
  const width = 1280, height = 720;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.style.display = "none";
  const shown = document.createElement("canvas");
  shown.width = width; shown.height = height;
  shown.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh";
  stage.replaceChildren(canvas, shown);
  const renderer = await Renderer.create({ canvas, width, height, backend });
  const target = createRenderTarget(renderer, { width, height, format: "rgba8", depth: false, label: "verify-explicit-depthless" });
  // The target has no depth buffer, so the draw order decides: the shelf after the floor behind it.
  const items: RenderItem[] = [
    { label: "floor", geometry: Geometry.box(), material: new UnlitMaterial({ color: [0.32, 0.34, 0.38, 1] }), modelMatrix: trs([0, -0.05, 0], [12, 0.1, 12]), renderOrder: -1 },
    { label: "shelf", geometry: Geometry.box(), material: new UnlitMaterial({ color: [0.58, 0.64, 0.72, 1] }), modelMatrix: trs([0, 1.1, 0], [3.2, 0.2, 2]) }
  ];
  const notes = new Set<string>();
  const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({
    preset: "sparks", count: 16384, origin: [0, 3.2, 0], depthCollision: { bounce: 0.35, groundY: -10 }
  }), { onNote: (code) => notes.add(code) });
  const atlas = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
  let handle: ParticleBatchHandle | null = null;
  const view = lookAt([0, 3.2, 6.5], [0, 1.1, 0]);
  const projection = perspective((45 * Math.PI) / 180, width / height, 0.1, 100);
  const source = {
    renderItems: items,
    cameraPosition: [0, 3.2, 6.5] as const,
    vfx: {
      feed(hook: ParticleRenderHook) {
        handle ??= hook.upsertBatch({
          key: "verify-explicit-sparks", capacity: runner.capacity, source: "compute", compute: runner, atlas,
          blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false
        });
      },
      afterDraw(diagnostics: { readonly errors: readonly { readonly code: string }[] }) {
        for (const error of diagnostics.errors) notes.add(error.code);
      }
    }
  };
  const frame = () => renderer.render({ source: source as never, camera: { viewMatrix: view, projectionMatrix: projection }, target });
  const settleMs = 2500;
  const start = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      frame();
      if (performance.now() - start < settleMs) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  const pixels = await readRenderTargetPixels(renderer, target);
  const image = new ImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    // Readback rows are bottom-to-top.
    image.data.set((pixels as Uint8Array).subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
  }
  shown.getContext("2d")!.putImageData(image, 0, 0);
  // Keep rendering so frame-time sampling measures the offscreen frame (prepass + step + draw).
  const loop = () => { frame(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  const report = {
    case: caseId,
    requestedBackend: backend,
    backend: renderer.device.kind,
    particleBackend: runner.backend,
    targetHasDepth: Boolean(target.depthTexture),
    effectNotes: [...notes],
    warnings: [] as string[]
  };
  (window as unknown as Record<string, unknown>).__AURA_EFFECTS_VERIFY__ = report;
  status.textContent = `${caseId} · ${report.backend} · ${report.particleBackend} · ${report.effectNotes.join(",") || "no notes"}`;
  document.body.dataset.aura3dReady = "true";
}

async function main(): Promise<void> {
  if (caseId === "gpu-particles-explicit-target") return explicitTargetCase();
  const spec = CASES[caseId];
  if (!spec) throw new Error(`unknown case "${caseId}" (cases: ${Object.keys(CASES).join(", ")})`);
  const app = createAuraApp(stage, {
    scene: spec.build(),
    renderer: { backend, allowFallback: false }
  });
  await app.ready?.();
  spec.after?.(app);
  await new Promise((resolve) => setTimeout(resolve, spec.settleSeconds * 1000));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const diag = app.diagnostics() as unknown as { effects?: { errors?: readonly { code: string; message: string }[] }; errors?: readonly unknown[]; warnings?: readonly string[] };
  const report = {
    case: caseId,
    requestedBackend: backend,
    backend: app.backend,
    effectNotes: diag.effects?.errors?.map((e) => e.code) ?? [],
    errors: diag.errors ?? [],
    warnings: diag.warnings ?? []
  };
  (window as unknown as Record<string, unknown>).__AURA_EFFECTS_VERIFY__ = report;
  status.textContent = `${caseId} · ${app.backend} · ${report.effectNotes.join(",") || "no notes"}`;
  document.body.dataset.aura3dReady = "true";
}

main().catch((error: unknown) => {
  status.textContent = `error: ${error instanceof Error ? error.message : String(error)}`;
  (window as unknown as Record<string, unknown>).__AURA_EFFECTS_VERIFY__ = { case: caseId, error: String(error) };
  document.body.dataset.aura3dReady = "error";
});
