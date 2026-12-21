/**
 * GPU verification route for the post-chain gap lane (audit rows 20, 21, 22, 23, 36).
 *
 * `?case=<id>&backend=webgl2|webgpu[&quality=low|medium|high|ultra]`. Every case is a plain scene built from public
 * builders; nothing is mounted by hand. After the case's settle time (temporal cases wait for history to fill) the page
 * sets `data-aura3d-ready="true"` on <body> and publishes `window.__AURA_POST_CHAIN_VERIFY__` with the active backend,
 * the post stages that ran (`diagnostics().post.stagesRan`), the skip reasons (`post.skipped`) and the measured mean
 * frame time over the last 120 frames, so the capture can check both pixels and the stage trace.
 *
 * Cases owned by the sub-lanes (temporal TAA/motion blur, contact shadows) live in `./cases/*.ts` and are merged in.
 */
import {
  camera,
  createAuraApp,
  effects,
  group,
  instances,
  lights,
  material,
  primitives,
  resolveQrFlags,
  scene,
  texture,
  type AuraApp,
  type AuraSceneBuilder
} from "@aura3d/engine";
import { Geometry, Renderer, UnlitMaterial, createDepthTextureBinding } from "@aura3d/rendering";
import { setRendererQrFlags } from "@aura3d/rendering/lanes";

type Backend = "webgl2" | "webgpu";
type Quality = "low" | "medium" | "high" | "ultra";

const params = new URLSearchParams(location.search);
const caseId = params.get("case") ?? "ao-ssgi-legacy-ca";
const backend: Backend = params.get("backend") === "webgpu" ? "webgpu" : "webgl2";
const qualityParam = params.get("quality");
const quality: Quality | undefined = qualityParam === "low" || qualityParam === "medium" || qualityParam === "high" || qualityParam === "ultra" ? qualityParam : undefined;
const status = document.getElementById("status")!;
const stage = document.getElementById("stage")!;

/** A case: the scene, how long to settle, optional per-frame animation, and an optional MSAA/TAA/quality pin. */
export interface PostChainCase {
  readonly settleSeconds: number;
  build(): AuraSceneBuilder;
  after?(app: AuraApp): void;
  readonly quality?: Quality;
}

function checker(a: [number, number, number], b: [number, number, number], cells = 8) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const o = (y * size + x) * 4;
      const c = (Math.floor(x / cells) + Math.floor(y / cells)) % 2 === 0 ? a : b;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
    }
  }
  return texture.data({ width: size, height: size, data, colorSpace: "srgb" });
}

/** Floor, three columns at 2 m / 6 m / 14 m and a key light: AO creases, a focus plane and depth contrast. */
export function depthStage(): AuraSceneBuilder {
  return scene()
    .camera(camera.perspective({ position: [0, 1.6, 4.5], target: [0, 1, -4], fov: 50, near: 0.1, far: 120 }))
    .add(lights.directional({ name: "key", position: [4, 8, 3], target: [0, 0, 0], intensity: 1.2, shadow: true }))
    // AO darkens indirect light only, so the crease is measurable only where the fill is a real share of the light.
    .add(lights.ambient({ name: "fill", intensity: 1.4 }))
    .add(primitives.plane({ name: "floor", size: [40, 40], material: material.pbr({ texture: checker([200, 200, 200], [90, 90, 96]), roughness: 0.8 }) }))
    .add(primitives.box({ name: "near-column", size: [0.6, 2, 0.6], material: material.pbr({ color: "#ef4444" }) }).position(-1, 1, 2))
    .add(primitives.box({ name: "mid-column", size: [0.6, 2, 0.6], material: material.pbr({ color: "#22c55e" }) }).position(0.6, 1, -2))
    .add(primitives.box({ name: "far-column", size: [0.6, 2, 0.6], material: material.pbr({ color: "#3b82f6" }) }).position(-0.4, 1, -10))
    .add(primitives.box({ name: "wall", size: [12, 4, 0.4], material: material.pbr({ color: "#d6d3d1" }) }).position(0, 2, -14));
}

const CORE_CASES: Record<string, PostChainCase> = {
  // Row 20: S2 AO + SSGI next to a legacy pass that used to force the frame off the native chain (chromatic aberration).
  "ao-ssgi-legacy-ca": {
    settleSeconds: 0.8,
    build: () => depthStage()
      .add(effects.ambientOcclusion({ intensity: 1.2, radius: 0.6 }))
      .add(effects.indirectLight({ intensity: 1 }))
      .add(effects.chromaticAberration({ intensity: 0.004 }))
  },
  // Row 20: AO + film grain + contact occlusion on a 4x MSAA forward target (High tier, MSAA).
  "ao-msaa-grain": {
    settleSeconds: 0.8,
    quality: "high",
    build: () => depthStage()
      .add(effects.antiAlias({ mode: "msaa" }))
      .add(effects.ambientOcclusion({ intensity: 1.2, radius: 0.6 }))
      .add(effects.filmGrain({ intensity: 0.12 }))
  },
  // Row 20: AO + SSGI + scene DoF together on an LDR (rgba8) scene target: depth stages convert the source format.
  "ao-ssgi-dof-ldr": {
    settleSeconds: 0.8,
    build: () => depthStage()
      .add(effects.ambientOcclusion({ intensity: 1 }))
      .add(effects.indirectLight({ intensity: 0.8 }))
      .add(effects.depthOfField({ focusDistance: 4.5, fStop: 1.8 }))
  },
  // Row 22: DoF on textured, instanced and transparent draws (glass pane in the focus plane) with MSAA.
  "dof-textured-instanced-transparent-msaa": {
    settleSeconds: 0.8,
    quality: "high",
    build: () => depthStage()
      .add(effects.antiAlias({ mode: "msaa" }))
      .add(instances.box({
        name: "crates", size: [0.5, 0.5, 0.5], material: material.pbr({ texture: checker([230, 180, 60], [60, 40, 20], 4) }),
        transforms: Array.from({ length: 24 }, (_, i) => ({ position: [-3 + (i % 6) * 1.2, 0.25, -1 - Math.floor(i / 6) * 3] as [number, number, number] }))
      }))
      .add(primitives.box({ name: "glass-pane", size: [1.6, 1.6, 0.05], material: material.glass({ color: "#a5f3fc", opacity: 0.7 }) }).position(1.4, 1, 0.5))
      .add(effects.depthOfField({ focusDistance: 4, fStop: 1.4 }))
  },
  // Row 22: DoF next to TAA (Ultra) — used to be skipped as an unsupported combination.
  "dof-with-taa": {
    settleSeconds: 1.2,
    quality: "ultra",
    build: () => depthStage()
      .add(effects.antiAlias({ mode: "taa" }))
      .add(effects.depthOfField({ focusDistance: 8, fStop: 2 }))
  },
  // Row 36: targeted outline on WebGPU with MSAA; the near column partly hides the outlined mid column.
  "outline-targets-msaa": {
    settleSeconds: 0.6,
    quality: "high",
    build: () => depthStage()
      .add(effects.antiAlias({ mode: "msaa" }))
      .add(effects.outline({ targets: ["mid-column"], color: "#facc15", width: 3, hiddenInkColor: "#38bdf8" }))
  },
  // Row 36: targeted outline on a moving, rotating group target without MSAA.
  "outline-targets-moving": {
    settleSeconds: 0.8,
    build: () => depthStage()
      .add(group("hero", [primitives.sphere({ name: "hero-body", size: [1, 1, 1], material: material.pbr({ color: "#e879f9" }) }).position(0, 0.5, 0)], { position: [0, 0, 0.5] }).runtime({ id: "hero" }))
      .add(effects.antiAlias({ mode: "off" }))
      .add(effects.outline({ targets: ["hero"], color: "#f97316", width: 4 })),
    after(app) {
      const hero = app.nodes.get("hero");
      app.onFrame(({ time }) => hero?.setPosition(Math.sin(time * 1.5) * 1.5, 0, 0.5));
    }
  }
};

/** A self-running case (sub-lane modules): it mounts, steps, measures and returns its own report. */
interface SelfRunningCase {
  run(stage: HTMLElement, backend: Backend): Promise<unknown>;
}

/**
 * Row 20 follow-up: a caller-supplied CPU depth array on the legacy contact-shadow pass next to S2 AO, through the
 * renderer API (the only surface that accepts caller depth). WebGPU uploads the array into a depth attachment each frame
 * it changes; WebGL2 consumes it in the CPU kernel. The array is a far plane (0.9) with a raised band (0.4) in the middle
 * third of the rows, so contact darkening appears just beside the band edge.
 */
const CALLER_DEPTH_CASE: SelfRunningCase = {
  async run(host, requested) {
    const width = 640, height = 360;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.style.cssText = "width:100vw;height:100vh;display:block";
    host.append(canvas);
    // The flags every engine app resolves: a bare renderer without them stays on the pre-generator programs, whose unlit
    // shader has no WGSL.
    setRendererQrFlags(resolveQrFlags({ url: location.href }));
    const renderer = await Renderer.create({ backend: requested, canvas, width, height, clearColor: [0.55, 0.57, 0.6, 1] });
    const data = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data[y * width + x] = y > height / 3 && y < (2 * height) / 3 && x < width / 2 ? 0.4 : 0.9;
    const depth = createDepthTextureBinding({ label: "caller-depth", width, height, data });
    const geometry = Geometry.cube(1.4);
    const surface = new UnlitMaterial({ color: [0.85, 0.8, 0.7, 1] });
    const projection = new Float32Array([1.2, 0, 0, 0, 0, 2.1, 0, 0, 0, 0, -1.02, -1, 0, 0, -0.202, 0]);
    const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4, 1]);
    const camera = { viewMatrix: view, projectionMatrix: projection, projectionMetadata: { kind: "perspective" as const, near: 0.1, far: 10, mode: "standard" as const, clipRange: "minus-one-to-one" as const } };
    const frameTimes: number[] = [];
    let last = performance.now();
    for (let frame = 0; frame < 90; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      renderer.render({ renderItems: [{ geometry, material: surface }], postprocess: {
        v2: true, toneMapping: { operator: "aces" }, contactShadow: { depth, radius: 8, intensity: 1.2 },
        pipeline: { toneMapping: "aces", exposure: 1, ao: { intensity: 1 } }
      } } as never, camera as never);
      const now = performance.now(); frameTimes.push(now - last); last = now;
    }
    const diagnostics = renderer.getDiagnostics?.() as unknown as { postprocessPassNames?: readonly string[] } | undefined;
    const sorted = [...frameTimes].sort((a, b) => a - b);
    return { case: "caller-depth-ao-webgpu", requestedBackend: requested, backend: renderer.device.kind, passes: diagnostics?.postprocessPassNames ?? [],
      frameMs: { mean: frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length, p95: sorted[Math.floor(sorted.length * 0.95)] } };
  }
};

const SUB_LANE_CASES = import.meta.glob<Record<string, unknown>>("./cases/*.ts", { eager: true });

/** A case factory (contact-shadow sub-lane): `{ contact }` toggles the effect for the paired reference capture. */
type CaseFactory = (ctx: { readonly contact: boolean }) => { readonly settleSeconds: number; readonly scene: AuraSceneBuilder };

function allCases(): Record<string, PostChainCase | SelfRunningCase> {
  const merged: Record<string, PostChainCase | SelfRunningCase> = { ...CORE_CASES, "caller-depth-ao-webgpu": CALLER_DEPTH_CASE };
  const contact = params.get("contact") !== "off";
  for (const module of Object.values(SUB_LANE_CASES)) {
    for (const exported of Object.values(module)) {
      if (!exported || typeof exported !== "object") continue;
      for (const [id, entry] of Object.entries(exported as Record<string, unknown>)) {
        if (typeof entry === "function") {
          const factory = entry as CaseFactory;
          merged[id] = { get settleSeconds() { return factory({ contact }).settleSeconds; }, build: () => factory({ contact }).scene };
        } else if (entry && typeof entry === "object") merged[id] = entry as PostChainCase | SelfRunningCase;
      }
    }
  }
  return merged;
}

async function main(): Promise<void> {
  const cases = allCases();
  const found = cases[caseId];
  if (!found) throw new Error(`unknown case "${caseId}" (cases: ${Object.keys(cases).join(", ")})`);
  if ("run" in found && typeof found.run === "function") {
    const report = await found.run(stage, backend);
    (window as unknown as Record<string, unknown>).__AURA_POST_CHAIN_VERIFY__ = report;
    const r = report as { pass?: boolean; backend?: string; failures?: readonly string[] };
    status.textContent = `${caseId} · ${r.backend ?? backend} · ${r.pass === undefined ? "done" : r.pass ? "pass" : `fail: ${(r.failures ?? []).join(",")}`}`;
    document.body.dataset.aura3dReady = "true";
    return;
  }
  const spec = found as PostChainCase;
  const tier = quality ?? spec.quality;
  const app = createAuraApp(stage, {
    scene: spec.build(),
    // The contact on/off pair must differ only by the effect: authoring any post effect leaves the plain look's neutral curve.
    ...(caseId.startsWith("contact-") ? { output: { toneMapping: "aces" as const } } : {}),
    renderer: { backend, allowFallback: false, ...(tier ? { quality: tier } : {}) }
  });
  await app.ready?.();
  spec.after?.(app);
  const frameTimes: number[] = [];
  let last = performance.now();
  app.onFrame(() => {
    const now = performance.now();
    frameTimes.push(now - last);
    last = now;
    if (frameTimes.length > 120) frameTimes.shift();
  });
  await new Promise((resolve) => setTimeout(resolve, spec.settleSeconds * 1000));
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const diag = app.diagnostics() as unknown as { post?: { stagesRan?: readonly string[]; skipped?: readonly string[] }; warnings?: readonly string[] };
  const sorted = [...frameTimes].sort((a, b) => a - b);
  const report = {
    case: caseId,
    requestedBackend: backend,
    backend: app.backend,
    quality: tier ?? "auto",
    stagesRan: diag.post?.stagesRan ?? [],
    skipped: diag.post?.skipped ?? [],
    warnings: diag.warnings ?? [],
    frameMs: {
      mean: frameTimes.length ? frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length : null,
      p95: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null,
      samples: frameTimes.length
    }
  };
  (window as unknown as Record<string, unknown>).__AURA_POST_CHAIN_VERIFY__ = report;
  status.textContent = `${caseId} · ${app.backend} · ${report.skipped.join(",") || "no skips"} · ${report.frameMs.mean?.toFixed(2) ?? "?"} ms`;
  document.body.dataset.aura3dReady = "true";
}

main().catch((error: unknown) => {
  status.textContent = `error: ${error instanceof Error ? error.message : String(error)}`;
  (window as unknown as Record<string, unknown>).__AURA_POST_CHAIN_VERIFY__ = { case: caseId, error: String(error) };
  document.body.dataset.aura3dReady = "error";
});
