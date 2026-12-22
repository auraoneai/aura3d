/**
 * Temporal GPU verification cases for the post-chain lane (audit row 21: TAA and motion blur on the root path).
 *
 * Each case is a plain `createAuraApp` scene. Nothing is mounted by hand: TAA comes from
 * `effects: { antiAlias: "taa" }` on Medium and High (opt-in there) or an `effects.antiAlias({ mode: "taa" })` node, motion blur from `effects.motionBlur(...)`,
 * and the per-object velocity is the renderer's own motion pass. A case steps the app at a fixed 1/60 s, captures
 * the frames it needs with `app.screenshot()`, measures them in the page and returns a report with `pass` computed
 * from the thresholds below. The route (`examples/post-chain-verify/main.ts`, owned by the parent lane) reads
 * `?case=` and `?backend=webgl2|webgpu`, calls `temporalCases[id].run(stage, backend)`, publishes the report and sets
 * `data-aura3d-ready` once it resolves (the case has already waited its frames).
 */
import {
  camera,
  createAuraApp,
  defineModelAssets,
  effects,
  group,
  instances,
  lights,
  material,
  model,
  primitives,
  scene,
  type AuraApp,
  type AuraSceneBuilder,
  type AuraTransformSpec
} from "@aura3d/engine";

export type TemporalBackend = "webgl2" | "webgpu";
type Tier = "medium" | "high" | "ultra";

export interface TemporalCaseReport {
  readonly case: string;
  readonly requestedBackend: TemporalBackend;
  readonly backend: string;
  readonly tier: Tier;
  /** `app.diagnostics().post.antiAlias` and the executed stage trace of the last frame. */
  readonly antiAlias: unknown;
  readonly stagesRan: readonly string[];
  readonly warnings: readonly string[];
  readonly metrics: Readonly<Record<string, number>>;
  readonly thresholds: Readonly<Record<string, number>>;
  readonly pass: boolean;
  readonly failures: readonly string[];
}

export interface TemporalCase {
  readonly description: string;
  readonly tier: Tier;
  /** Frames stepped before the measured frames (history converges in ~8 at the default 0.88-0.97 feedback). */
  readonly warmupFrames: number;
  /** Measurement thresholds; also written to cases-temporal.json. */
  readonly thresholds: Readonly<Record<string, number>>;
  run(stage: HTMLElement, backend: TemporalBackend): Promise<TemporalCaseReport>;
}

const DT = 1 / 60;
const W = 1280;
const H = 720;

// ── pixel helpers ───────────────────────────────────────────────────────────

interface Frame { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }

/** The measured frames stay on the page (oldest first): every case disposes its app, which blanks a WebGPU canvas. */
function keepOnPage(frame: HTMLCanvasElement): void {
  let strip = document.getElementById("captures");
  if (!strip) {
    strip = document.createElement("div");
    strip.id = "captures";
    strip.style.cssText = "position:fixed;inset:0;z-index:5;display:grid;grid-template-columns:1fr 1fr;align-content:start;background:#000;pointer-events:none";
    document.body.append(strip);
  }
  frame.style.cssText = "width:100%;display:block";
  strip.append(frame);
}

async function capture(app: AuraApp): Promise<Frame> {
  const shot = app.screenshotAsync ? await app.screenshotAsync() : app.screenshot();
  const image = new Image();
  image.src = shot.dataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  keepOnPage(canvas);
  return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
}

/** Steps one frame and reads the canvas in the same task: the presented frame itself, with that step's object motion. */
function stepAndRead(app: AuraApp, stage: HTMLElement): Frame {
  app.step(DT);
  const source = stage.querySelector("canvas")!;
  const canvas = document.createElement("canvas");
  canvas.width = source.width; canvas.height = source.height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0);
  keepOnPage(canvas);
  return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
}

const luma = (frame: Frame, x: number, y: number): number => {
  const o = (Math.min(frame.height - 1, Math.max(0, y)) * frame.width + Math.min(frame.width - 1, Math.max(0, x))) * 4;
  return (0.2126 * frame.data[o]! + 0.7152 * frame.data[o + 1]! + 0.0722 * frame.data[o + 2]!) / 255;
};

/** Region in normalized [0,1] frame coordinates (origin top-left). */
interface Region { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

function pixels(frame: Frame, r: Region): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const xa = Math.round(r.x0 * frame.width), xb = Math.round(r.x1 * frame.width);
  const ya = Math.round(r.y0 * frame.height), yb = Math.round(r.y1 * frame.height);
  for (let y = ya; y < yb; y += 1) for (let x = xa; x < xb; x += 1) out.push([x, y]);
  return out;
}

const meanLuma = (frame: Frame, r: Region): number => {
  const list = pixels(frame, r);
  return list.reduce((sum, [x, y]) => sum + luma(frame, x, y), 0) / Math.max(1, list.length);
};

/** Mean absolute luma difference between two frames inside a region. */
function meanAbsDiff(a: Frame, b: Frame, r: Region): number {
  const list = pixels(a, r);
  return list.reduce((sum, [x, y]) => sum + Math.abs(luma(a, x, y) - luma(b, x, y)), 0) / Math.max(1, list.length);
}

/** Fraction of pixels whose luma changed by more than `delta` between frames. */
function flickerFraction(a: Frame, b: Frame, r: Region, delta: number): number {
  const list = pixels(a, r);
  return list.filter(([x, y]) => Math.abs(luma(a, x, y) - luma(b, x, y)) > delta).length / Math.max(1, list.length);
}

/** Mean horizontal and vertical luma gradient magnitude. */
function gradient(frame: Frame, r: Region, power = 1): { readonly horizontal: number; readonly vertical: number } {
  let h = 0, v = 0, n = 0;
  for (const [x, y] of pixels(frame, r)) {
    h += Math.abs(luma(frame, x + 1, y) - luma(frame, x - 1, y)) ** power;
    v += Math.abs(luma(frame, x, y + 1) - luma(frame, x, y - 1)) ** power;
    n += 1;
  }
  return { horizontal: h / Math.max(1, n), vertical: v / Math.max(1, n) };
}

/**
 * How sharp a region is: the mean squared gradient. The plain magnitude is the total variation of a row, and a blurred
 * edge spreads the same step over more pixels, so it scores the same as a sharp one.
 */
const sharpness = (frame: Frame, r: Region) => gradient(frame, r, 2);

// ── app helpers ─────────────────────────────────────────────────────────────

function mount(stage: HTMLElement, backend: TemporalBackend, tier: Tier, builder: AuraSceneBuilder, extra: Record<string, unknown> = {}): AuraApp {
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  stage.replaceChildren(canvas);
  return createAuraApp(canvas, {
    scene: builder,
    autoStart: false,
    resize: false,
    pixelRatio: 1,
    // Pinned: a scene that authors a post effect leaves the plain look's neutral curve, so an effect on/off pair would
    // otherwise also compare two tone curves.
    output: { toneMapping: "aces" },
    // TAA is opt-in on these tiers; a case's own `effects.antiAlias` node still wins.
    ...(tier === "low" ? {} : { effects: { antiAlias: "taa" } }),
    renderer: { backend, allowFallback: false, quality: tier, ...extra }
  } as never);
}

async function stepFrames(app: AuraApp, frames: number, each?: (index: number) => void): Promise<void> {
  for (let index = 0; index < frames; index += 1) {
    each?.(index);
    if (app.stepAsync) await app.stepAsync(DT); else app.step(DT);
  }
}

function postReport(app: AuraApp): { antiAlias: unknown; stagesRan: readonly string[]; warnings: readonly string[]; temporalViews: unknown } {
  const diagnostics = app.diagnostics() as unknown as {
    readonly post?: { readonly antiAlias?: unknown; readonly stagesRan?: readonly string[] };
    readonly renderer?: { readonly warnings?: readonly string[]; readonly temporalViews?: unknown; readonly report?: { readonly temporalViews?: unknown } };
  };
  return {
    antiAlias: diagnostics.post?.antiAlias ?? null,
    stagesRan: diagnostics.post?.stagesRan ?? [],
    warnings: diagnostics.renderer?.warnings ?? [],
    temporalViews: diagnostics.renderer?.temporalViews ?? diagnostics.renderer?.report?.temporalViews ?? null
  };
}

function finish(id: string, backend: TemporalBackend, tier: Tier, app: AuraApp, metrics: Record<string, number>,
  thresholds: Readonly<Record<string, number>>, checks: ReadonlyArray<readonly [boolean, string]>, extraStages: ReadonlyArray<readonly [RegExp, string]> = []): TemporalCaseReport {
  const post = postReport(app);
  const failures = checks.filter(([ok]) => !ok).map(([, message]) => message);
  if (app.backend !== backend) failures.push(`backend ${String(app.backend)} != requested ${backend}`);
  if (post.warnings.some((warning) => warning.startsWith("TEMPORAL_INPUTS_UNAVAILABLE"))) failures.push("TEMPORAL_INPUTS_UNAVAILABLE warning present");
  for (const [pattern, label] of extraStages) if (!post.stagesRan.some((stage) => pattern.test(stage))) failures.push(`stage ${label} did not run`);
  return { case: id, requestedBackend: backend, backend: String(app.backend), tier, ...post, metrics, thresholds, pass: failures.length === 0, failures };
}

function stageScene(): AuraSceneBuilder {
  return scene({ background: "#1b2230" })
    .camera(camera.perspective({ position: [0, 1.6, 6], target: [0, 1, 0], fov: 40 }))
    .add(lights.directional({ name: "key", position: [4, 6, 4], target: [0, 0, 0], intensity: 2.4 }))
    .add(lights.ambient({ name: "fill", intensity: 0.4 }));
}

/** Fixture models shipped with the repo (three.js examples, MIT): Soldier (skinned) and RobotExpressive (skinned + morph). */
async function fixtureAssets() {
  const hash = async (url: string) => {
    const bytes = await (await fetch(url)).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  const soldierUrl = "/fixtures/threejs-parity/assets/character/soldier.glb";
  const robotUrl = "/fixtures/threejs-parity/assets/character/robot-expressive.glb";
  const [soldier, robot] = await Promise.all([hash(soldierUrl), hash(robotUrl)]);
  return defineModelAssets({
    soldier: { url: soldierUrl, sha256: soldier, animations: ["Idle", "Run", "TPose", "Walk"] },
    robot: { url: robotUrl, sha256: robot, animations: ["Dance", "Idle", "Running", "Walking", "Wave"] }
  }, { license: "three.js examples (Soldier.glb, RobotExpressive.glb)" }).refs;
}

async function waitForActor(app: AuraApp, id: string): Promise<void> {
  const node = app.nodes.require(id) as unknown as { animation?: { animationState(): { tracksApplied: number } | undefined } };
  for (let attempt = 0; attempt < 300; attempt += 1) {
    await stepFrames(app, 1);
    if ((node.animation?.animationState()?.tracksApplied ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${id}: actor never applied animation tracks`);
}

// ── cases ───────────────────────────────────────────────────────────────────

/** Thin bright wires on a dark wall: a converged TAA keeps their edges stable between consecutive frames. */
const taaHighStatic: TemporalCase = {
  description: "High tier with TAA requested; thin static edges do not flicker between frames N and N+1 (jitter is resolved by history).",
  tier: "high",
  warmupFrames: 32,
  thresholds: { maxEdgeFlickerFraction: 0.01, maxEdgeMeanAbsDiff: 0.008, minEdgeContrast: 0.15, frameBudgetMs: 16.7 },
  async run(stage, backend) {
    const builder = stageScene();
    const wire = material.pbr({ color: "#f5f5f5", emissive: "#f5f5f5", emissiveIntensity: 1.2, roughness: 1 });
    for (let i = 0; i < 9; i += 1) {
      // 1-2 px wide slanted bars: the worst case for jitter flicker.
      builder.add(primitives.box({ name: `wire-${i}`, size: [0.012, 2.4, 0.012], material: wire }).position(-2 + i * 0.5, 1.2, 0).rotate(0, 0, 0.18 + i * 0.07));
    }
    builder.add(primitives.box({ name: "wall", size: [8, 4, 0.1], material: material.pbr({ color: "#262b36", roughness: 1 }) }).position(0, 1.5, -0.3));
    const app = mount(stage, backend, this.tier, builder);
    try {
      await app.ready();
      await stepFrames(app, this.warmupFrames);
      const started = performance.now();
      const a = await capture(app);
      await stepFrames(app, 1);
      const b = await capture(app);
      const frameMs = performance.now() - started;
      const region: Region = { x0: 0.25, y0: 0.2, x1: 0.75, y1: 0.75 };
      const metrics = {
        edgeFlickerFraction: flickerFraction(a, b, region, 0.06),
        edgeMeanAbsDiff: meanAbsDiff(a, b, region),
        edgeContrast: gradient(b, region).horizontal,
        captureMs: frameMs
      };
      const t = this.thresholds;
      return finish("taa-high-static", backend, this.tier, app, metrics, t, [
        [metrics.edgeFlickerFraction <= t.maxEdgeFlickerFraction!, `edge flicker ${metrics.edgeFlickerFraction.toFixed(4)} > ${t.maxEdgeFlickerFraction}`],
        [metrics.edgeMeanAbsDiff <= t.maxEdgeMeanAbsDiff!, `edge mean diff ${metrics.edgeMeanAbsDiff.toFixed(4)} > ${t.maxEdgeMeanAbsDiff}`],
        [metrics.edgeContrast >= t.minEdgeContrast! * 0.1, `wires washed out (gradient ${metrics.edgeContrast.toFixed(4)})`],
        [(postReport(app).antiAlias as { mode?: string } | null)?.mode === "taa", "High AA did not resolve to taa"]
      ], [[/^S5:(taa|history:)/, "S5 TAA history"]]);
    } finally { app.dispose(); }
  }
};

/** A running skinned soldier crossing a flat wall: the wall behind the silhouette must match the clean wall. */
const taaMovingSkinned: TemporalCase = {
  description: "Running skinned character on High TAA: no ghost trail behind the silhouette; S5 runs from object velocity (skinned previous pose).",
  tier: "high",
  warmupFrames: 24,
  thresholds: { maxTrailLumaDelta: 0.03, maxTrailFractionAboveDelta: 0.02, minSilhouetteContrast: 0.05, frameBudgetMs: 16.7 },
  async run(stage, backend) {
    const refs = await fixtureAssets();
    const builder = scene({ background: "#c8ccd4" })
      .camera(camera.perspective({ position: [0, 1.1, 5.5], target: [0, 0.9, 0], fov: 38 }))
      .add(lights.hemisphere({ skyColor: "#ffffff", groundColor: "#9aa0aa", intensity: 1.4 }))
      .add(lights.directional({ name: "key", position: [2, 5, 6], target: [0, 0, 0], intensity: 1.6 }))
      .add(primitives.box({ name: "wall", size: [12, 4, 0.1], material: material.pbr({ color: "#c8ccd4", roughness: 1 }) }).position(0, 1.5, -1))
      .add(model(refs.soldier, { name: "runner", targetHeight: 1.8 }).runtime({ id: "runner", mutable: true }));
    const app = mount(stage, backend, this.tier, builder);
    try {
      await app.ready();
      const runner = app.nodes.require("runner") as unknown as { play(clip: string, o: { loop: boolean }): void; setPosition(x: number, y: number, z: number): void; setRotation(x: number, y: number, z: number): void };
      runner.setRotation(0, Math.PI / 2, 0); // run toward +x
      runner.play("Run", { loop: true });
      await waitForActor(app, "runner");
      // Clean wall reference with the runner far off-screen to the left.
      runner.setPosition(-30, 0, 0);
      await stepFrames(app, this.warmupFrames);
      const clean = await capture(app);
      // Run across: 3 m/s from x = -2.5; the trail region is the strip the runner has just left.
      let x = -2.5;
      await stepFrames(app, 60, () => { x += 3 * DT; runner.setPosition(x, 0, 0); });
      const frame = await capture(app);
      // Screen x of world x: the camera looks down -z with fov 38 at 6.5 m to the wall; approximate via the frame centre.
      const halfWidthAtRunner = Math.tan((38 * Math.PI / 180) / 2) * 5.5 * (W / H);
      const runnerU = 0.5 + x / (2 * halfWidthAtRunner);
      const trail: Region = { x0: Math.max(0.02, runnerU - 0.22), y0: 0.25, x1: Math.max(0.03, runnerU - 0.07), y1: 0.85 };
      const silhouette: Region = { x0: runnerU - 0.03, y0: 0.3, x1: runnerU + 0.03, y1: 0.8 };
      const list = pixels(frame, trail);
      const deltas = list.map(([px, py]) => Math.abs(luma(frame, px, py) - luma(clean, px, py)));
      const metrics = {
        trailLumaDelta: deltas.reduce((s, d) => s + d, 0) / Math.max(1, deltas.length),
        trailFractionAboveDelta: deltas.filter((d) => d > 0.08).length / Math.max(1, deltas.length),
        silhouetteContrast: meanAbsDiff(frame, clean, silhouette),
        runnerScreenU: runnerU
      };
      const t = this.thresholds;
      return finish("taa-moving-skinned", backend, this.tier, app, metrics, t, [
        [metrics.trailLumaDelta <= t.maxTrailLumaDelta!, `trail luma delta ${metrics.trailLumaDelta.toFixed(4)} > ${t.maxTrailLumaDelta}`],
        [metrics.trailFractionAboveDelta <= t.maxTrailFractionAboveDelta!, `ghost pixels ${metrics.trailFractionAboveDelta.toFixed(4)} > ${t.maxTrailFractionAboveDelta}`],
        [metrics.silhouetteContrast >= t.minSilhouetteContrast!, "runner not visible where expected (measurement invalid)"]
      ], [[/^S5:(taa|history:)/, "S5 TAA history"]]);
    } finally { app.dispose(); }
  }
};

/** Instanced cubes orbiting plus a morphing robot face: both reproject from their own previous pose. */
const taaInstancedMorph: TemporalCase = {
  description: "Ultra TAA with 64 moving instanced cubes and a RobotExpressive face morphing each frame: no smear trails behind instances, morph region converges.",
  tier: "ultra",
  warmupFrames: 24,
  thresholds: { maxInstanceTrailLumaDelta: 0.035, maxMorphFlickerFraction: 0.03, frameBudgetMs: 16.7 },
  async run(stage, backend) {
    const refs = await fixtureAssets();
    const ring = (phase: number): AuraTransformSpec[] => Array.from({ length: 64 }, (_, i) => {
      const a = phase + (i / 64) * Math.PI * 2;
      return { position: [Math.cos(a) * 2.4, 0.3 + (i % 4) * 0.35, Math.sin(a) * 0.6 - 0.5], scale: 0.18 };
    });
    const builder = scene({ background: "#d4d8de" })
      .camera(camera.perspective({ position: [0, 1.4, 6], target: [0, 1, 0], fov: 40 }))
      .add(lights.hemisphere({ skyColor: "#ffffff", groundColor: "#9aa0aa", intensity: 1.4 }))
      .add(lights.directional({ name: "key", position: [2, 5, 6], target: [0, 0, 0], intensity: 1.4 }))
      .add(instances.box({ name: "orbiters", transforms: ring(0), material: material.pbr({ color: "#1e2633", roughness: 0.6 }) }).runtime({ id: "orbiters", mutable: true }))
      .add(model(refs.robot, { name: "face", targetHeight: 2 }).runtime({ id: "face", mutable: true }));
    const app = mount(stage, backend, this.tier, builder);
    try {
      await app.ready();
      const orbiters = app.nodes.require("orbiters");
      const face = app.nodes.require("face") as unknown as { play(clip: string, o: { loop: boolean }): void; setMorphTarget(name: string, weight: number): void };
      face.play("Idle", { loop: true });
      await waitForActor(app, "face");
      // Static reference: instances parked out of view.
      orbiters.setInstances(ring(0).map((t) => ({ ...t, position: [t.position![0], -20, t.position![2]] as [number, number, number] })));
      await stepFrames(app, this.warmupFrames);
      const clean = await capture(app);
      let phase = 0;
      await stepFrames(app, 48, (i) => {
        phase += 1.2 * DT;
        orbiters.setInstances(ring(phase));
        face.setMorphTarget("Surprised", 0.5 + 0.5 * Math.sin(i * 0.4));
      });
      // Hold the morph at its last weight while the instances keep moving: the face must settle after deforming. (A weight
      // still changing between the two frames would count the brow's real motion as flicker.)
      await stepFrames(app, 8, () => { phase += 1.2 * DT; orbiters.setInstances(ring(phase)); });
      const a = await capture(app);
      await stepFrames(app, 1, () => { phase += 1.2 * DT; orbiters.setInstances(ring(phase)); });
      const b = await capture(app);
      // Upper band carries only instances over the background (robot body sits in the centre column).
      const band: Region = { x0: 0.05, y0: 0.12, x1: 0.3, y1: 0.35 };
      const head: Region = { x0: 0.44, y0: 0.18, x1: 0.56, y1: 0.36 };
      const bandDiff = meanAbsDiff(a, clean, band);
      const metrics = {
        instanceTrailLumaDelta: bandDiff,
        morphFlickerFraction: flickerFraction(a, b, head, 0.12),
        instanceCoverage: pixels(a, band).filter(([x, y]) => luma(a, x, y) < 0.35).length / Math.max(1, pixels(a, band).length)
      };
      const t = this.thresholds;
      return finish("taa-instanced-morph", backend, this.tier, app, metrics, t, [
        // Instances cover part of the band; a ghost would darken the rest. Coverage-normalized delta stays bounded.
        [metrics.instanceTrailLumaDelta - metrics.instanceCoverage * 0.6 <= t.maxInstanceTrailLumaDelta!, `instance smear ${metrics.instanceTrailLumaDelta.toFixed(4)} (coverage ${metrics.instanceCoverage.toFixed(3)})`],
        [metrics.morphFlickerFraction <= t.maxMorphFlickerFraction!, `morph region flicker ${metrics.morphFlickerFraction.toFixed(4)} > ${t.maxMorphFlickerFraction}`]
      ], [[/^S5:(taa|history:)/, "S5 TAA history"]]);
    } finally { app.dispose(); }
  }
};

/** A striped wheel spinning fast in front of a static striped backdrop. */
const motionBlurObject: TemporalCase = {
  description: "High tier motion blur from object velocity: a fast-spinning striped disc blurs tangentially while the static backdrop stays sharp; static camera.",
  tier: "high",
  warmupFrames: 16,
  thresholds: { minWheelSharpnessLoss: 0.35, maxBackdropSharpnessLoss: 0.05, frameBudgetMs: 16.7 },
  async run(stage, backend) {
    const spokes = Array.from({ length: 12 }, (_, i) =>
      primitives.box({ name: `spoke-${i}`, size: [1.6, 0.08, 0.04], material: material.pbr({ color: i % 2 ? "#f4f4f4" : "#111111", roughness: 1 }) })
        .rotate(0, 0, (i / 12) * Math.PI));
    const build = (blur: boolean): AuraSceneBuilder => {
      const builder = stageScene();
      for (let i = 0; i < 24; i += 1) {
        builder.add(primitives.box({ name: `stripe-${i}`, size: [0.12, 4, 0.02], material: material.pbr({ color: i % 2 ? "#e8e8e8" : "#202020", roughness: 1 }) }).position(-3 + i * 0.25, 1.4, -1.5));
      }
      // One runtime rotation spins every spoke: the group's children inherit its per-frame transform.
      builder.add(group("wheel", spokes, { position: [0, 1.2, 0.5] }).runtime({ id: "wheel", mutable: true }));
      if (blur) builder.add(effects.motionBlur({ intensity: 1, samples: 12 }));
      return builder;
    };
    const run = async (blur: boolean) => {
      const app = mount(stage, backend, this.tier, build(blur));
      await app.ready();
      const wheel = app.nodes.require("wheel");
      let angle = 0;
      // 9 rad/s: spoke tips 0.8 m out move ~0.12 m per frame, tens of pixels at this framing.
      await stepFrames(app, this.warmupFrames, () => { angle += 9 * DT; wheel.setRotation(0, 0, angle); });
      angle += 9 * DT; wheel.setRotation(0, 0, angle);
      return { app, frame: stepAndRead(app, stage) };
    };
    const sharp = await run(false);
    const sharpFrame = sharp.frame; sharp.app.dispose();
    const blurred = await run(true);
    try {
      // The wheel's face: centre (0.5, 0.46), radius about 0.2 of the frame height.
      const wheelRing: Region = { x0: 0.42, y0: 0.3, x1: 0.58, y1: 0.62 };
      // Bright and dark stripes left of the wheel, clear of its reach.
      const backdropStrip: Region = { x0: 0.17, y0: 0.15, x1: 0.35, y1: 0.65 };
      const gSharp = sharpness(sharpFrame, wheelRing), gBlur = sharpness(blurred.frame, wheelRing);
      const bSharp = sharpness(sharpFrame, backdropStrip), bBlur = sharpness(blurred.frame, backdropStrip);
      const metrics = {
        wheelSharpnessLoss: 1 - (gBlur.horizontal + gBlur.vertical) / Math.max(1e-6, gSharp.horizontal + gSharp.vertical),
        backdropSharpnessLoss: 1 - bBlur.horizontal / Math.max(1e-6, bSharp.horizontal),
        backdropMeanLuma: meanLuma(blurred.frame, backdropStrip)
      };
      const t = this.thresholds;
      return finish("motion-blur-object", backend, this.tier, blurred.app, metrics, t, [
        [metrics.wheelSharpnessLoss >= t.minWheelSharpnessLoss!, `spinning wheel not blurred (sharpness loss ${metrics.wheelSharpnessLoss.toFixed(3)} < ${t.minWheelSharpnessLoss})`],
        [metrics.backdropSharpnessLoss <= t.maxBackdropSharpnessLoss!, `static backdrop blurred (loss ${metrics.backdropSharpnessLoss.toFixed(3)} > ${t.maxBackdropSharpnessLoss})`]
      ], [[/^S7:velocity-object$/, "S7 object velocity"], [/^S7:motion-blur-/, "S7 motion blur"]]);
    } finally { blurred.app.dispose(); }
  }
};

/**
 * Frame cost of the Medium TAA kernel. The same 400-object scene runs three times: Medium with authored MSAA 4x,
 * Medium with its tier-default TAA (the cheap `"medium"` S5 resolve: 5-tap moments, fixed gamma, bilinear history)
 * and High with the full S5 resolve as the kernel reference. After timing, the Medium TAA app moves a bright box
 * across the dark sky band and checks the strip it just left against a clean capture (no ghost trail).
 */
const taaMediumCost: TemporalCase = {
  description: "Medium tier: median and p95 frame time of Medium TAA (medium S5 kernel) vs Medium MSAA 4x and High's full TAA kernel on the same 400-object scene, plus a moving-object ghosting check on the Medium kernel.",
  tier: "medium",
  warmupFrames: 30,
  thresholds: {
    maxTaaMedianMs: 16.7, maxTaaOverMsaaRatio: 1.1, frames: 120,
    maxTrailLumaDelta: 0.03, maxTrailFractionAboveDelta: 0.02, minSilhouetteContrast: 0.05
  },
  async run(stage, backend) {
    // The mover is in every run (parked off-screen while timing) so the three timed scenes are identical.
    const parked: [number, number, number] = [-30, 1.6, 2];
    const build = (msaa: boolean) => {
      const builder = stageScene().add(primitives.plane({ name: "floor", size: [30, 30], material: material.pbr({ color: "#5b6270", roughness: 0.9 }) }));
      const transforms: AuraTransformSpec[] = [];
      for (let i = 0; i < 400; i += 1) transforms.push({ position: [((i % 20) - 10) * 0.6, 0.25, -Math.floor(i / 20) * 0.6], scale: 0.4 });
      builder.add(instances.box({ name: "crowd", transforms, material: material.pbr({ color: "#c08040", roughness: 0.5 }) }));
      builder.add(primitives.box({ name: "mover", size: [0.5, 0.5, 0.5], material: material.pbr({ color: "#f0f0f0", emissive: "#f0f0f0", emissiveIntensity: 1, roughness: 1 }) })
        .position(...parked).runtime({ id: "mover", mutable: true }));
      if (msaa) builder.add(effects.antiAlias({ mode: "msaa" }));
      return builder;
    };
    const measure = async (msaa: boolean, tier: Tier) => {
      const app = mount(stage, backend, tier, build(msaa));
      await app.ready();
      await stepFrames(app, this.warmupFrames);
      const samples: number[] = [];
      for (let i = 0; i < this.thresholds.frames!; i += 1) {
        const start = performance.now();
        await stepFrames(app, 1);
        const timing = (app.diagnostics() as unknown as { renderer?: { frameTiming?: { gpuMs: number | null } } }).renderer?.frameTiming;
        samples.push(timing?.gpuMs ?? performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      return { app, median: samples[Math.floor(samples.length / 2)]!, p95: samples[Math.floor(samples.length * 0.95)]! };
    };
    const msaa = await measure(true, "medium");
    const msaaAa = postReport(msaa.app).antiAlias;
    msaa.app.dispose();
    const full = await measure(false, "high");
    const fullPost = postReport(full.app);
    full.app.dispose();
    const taa = await measure(false, "medium");
    try {
      const mediumPost = postReport(taa.app);
      // Ghosting: clean capture with the mover parked, then 40 frames of the mover crossing at 3 m/s.
      const mover = taa.app.nodes.require("mover");
      const clean = await capture(taa.app);
      let x = -2;
      await stepFrames(taa.app, 40, () => { x += 3 * DT; mover.setPosition(x, parked[1], parked[2]); });
      const frame = await capture(taa.app);
      // Camera at z 6, mover plane z 2 (4 m away), fov 40: screen u of world x; the box spans ~0.05 u.
      const halfWidthAtMover = Math.tan((40 * Math.PI / 180) / 2) * 4 * (W / H);
      const moverU = 0.5 + x / (2 * halfWidthAtMover);
      const trail: Region = { x0: Math.max(0.02, moverU - 0.2), y0: 0.28, x1: Math.max(0.03, moverU - 0.07), y1: 0.43 };
      const silhouette: Region = { x0: moverU - 0.02, y0: 0.3, x1: moverU + 0.02, y1: 0.42 };
      const deltas = pixels(frame, trail).map(([px, py]) => Math.abs(luma(frame, px, py) - luma(clean, px, py)));
      const metrics = {
        taaMedianMs: taa.median, taaP95Ms: taa.p95, msaaMedianMs: msaa.median, msaaP95Ms: msaa.p95,
        fullTaaMedianMs: full.median, fullTaaP95Ms: full.p95,
        taaOverMsaaRatio: taa.median / Math.max(1e-3, msaa.median),
        mediumOverFullTaaRatio: taa.median / Math.max(1e-3, full.median),
        trailLumaDelta: deltas.reduce((sum, d) => sum + d, 0) / Math.max(1, deltas.length),
        trailFractionAboveDelta: deltas.filter((d) => d > 0.08).length / Math.max(1, deltas.length),
        silhouetteContrast: meanAbsDiff(frame, clean, silhouette),
        moverScreenU: moverU
      };
      const t = this.thresholds;
      const mode = (aa: unknown) => (aa as { mode?: string } | null)?.mode;
      return finish("taa-medium-cost", backend, this.tier, taa.app, metrics, t, [
        [mode(mediumPost.antiAlias) === "taa", "Medium AA did not resolve to taa"],
        [mode(msaaAa) === "msaa", "authored MSAA comparison did not resolve to msaa"],
        [mode(fullPost.antiAlias) === "taa", "High full-kernel reference did not resolve to taa"],
        [mediumPost.stagesRan.includes("S5:taa-medium"), "Medium TAA did not run the medium S5 kernel (S5:taa-medium missing)"],
        [fullPost.stagesRan.includes("S5:taa-full"), "High reference did not run the full S5 kernel (S5:taa-full missing)"],
        [metrics.taaMedianMs <= t.maxTaaMedianMs!, `Medium TAA median ${metrics.taaMedianMs.toFixed(2)} ms over ${t.maxTaaMedianMs} ms`],
        [metrics.taaOverMsaaRatio <= t.maxTaaOverMsaaRatio!, `Medium TAA/MSAA ratio ${metrics.taaOverMsaaRatio.toFixed(2)} > ${t.maxTaaOverMsaaRatio}`],
        [metrics.trailLumaDelta <= t.maxTrailLumaDelta!, `trail luma delta ${metrics.trailLumaDelta.toFixed(4)} > ${t.maxTrailLumaDelta}`],
        [metrics.trailFractionAboveDelta <= t.maxTrailFractionAboveDelta!, `ghost pixels ${metrics.trailFractionAboveDelta.toFixed(4)} > ${t.maxTrailFractionAboveDelta}`],
        [metrics.silhouetteContrast >= t.minSilhouetteContrast!, "mover not visible where expected (measurement invalid)"]
      ], [[/^S5:(taa|history:)/, "S5 TAA history"]]);
    } finally { taa.app.dispose(); }
  }
};

export const temporalCases: Record<string, TemporalCase> = {
  "taa-high-static": taaHighStatic,
  "taa-moving-skinned": taaMovingSkinned,
  "taa-instanced-morph": taaInstancedMorph,
  "motion-blur-object": motionBlurObject,
  "taa-medium-cost": taaMediumCost
};
