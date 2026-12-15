/**
 * three.js r187 parity (s11) harness: a metal sphere lit only by a prefiltered environment built with
 * `environments.pmrem()` and bound with `environments.prefiltered(...)`, on the back end named in the query string
 * (`?backend=webgl2` or `?backend=webgpu`).
 *
 * The environment is one bright strip light on a dark sky, so a mirror-smooth sphere shows a thin sharp reflection of
 * it and a rough sphere shows a wide soft one. There are no other lights: with no environment the sphere is black.
 */
import { camera, cameras, createAuraApp, environments, material, primitives, scene, type AuraSceneBuilder } from "@aura3d/engine";
import { Geometry, PBRMaterial, Renderer, createPmremGenerator, type PrefilteredEnvironment } from "@aura3d/engine/renderer";
import { CubeCameraReflectionCapture } from "@aura3d/rendering";

const SIZE = 128;

interface CaseResult {
  readonly id: string; readonly backend: string; readonly errors: readonly string[]; readonly warnings: readonly string[];
  /** Luminance (0..255) of the centre column, top to bottom. */
  readonly column: readonly number[];
  /** Mean luminance over the sphere's central disc. */
  readonly mean: number; readonly peak: number;
  /** Rows of the centre column brighter than half of the peak: the height of the reflected light. */
  readonly brightRows: number;
  /** Brightest and darkest luminance on the centre column inside the sphere (the outer 15% of its radius is left out). */
  readonly inner: { readonly max: number; readonly min: number };
  readonly dataUrl: string; readonly failure?: string;
}

declare global {
  interface Window {
    __PARITY_S11_PMREM__?: Record<string, unknown>;
    __R187_AUTHORED_CUBE__?: {
      backend?: string;
      samples?: readonly (readonly number[][])[];
      faceDrawCalls?: readonly number[];
      faceMaxChannels?: readonly number[];
      reflected?: readonly number[];
      roughReflected?: readonly number[];
      mipCount?: number;
      errors?: readonly string[];
      failure?: string;
    };
  }
}

const requested = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";

/**
 * Dim sky (0.05) with one horizontal strip (0.9) a little above the horizon. Both values stay below 1 so nothing
 * clips with tone mapping off, and the sky is bright enough to survive an 8-bit linear frame.
 */
function stripEquirect(): { width: number; height: number; data: Float32Array } {
  const width = 256, height = 128;
  const data = new Float32Array(width * height * 3).fill(0.05);
  for (let y = 44; y < 50; y += 1) for (let x = 0; x < width; x += 1) data.set([0.9, 0.9, 0.9], (y * width + x) * 3);
  return { width, height, data };
}

/**
 * `fromScene` / `fromSceneAsync` through a renderer: one emissive box on the +X axis is captured into six faces. The
 * +X face then holds the box's radiance (above 1: the capture is half float), the other faces hold none of it.
 */
async function sceneCapture(): Promise<Record<string, unknown>> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  document.body.append(canvas);
  const renderer = await Renderer.create({ backend: requested, canvas, width: 32, height: 32, clearColor: [0, 0, 0, 1] });
  const geometry = Geometry.litCube(2);
  const emissive = new PBRMaterial({ baseColor: [0, 0, 0, 1], roughness: 1, metallic: 0, emissiveColor: [1, 0.5, 0.25], emissiveStrength: 3, renderState: { cullMode: "none" } });
  const items = [{ geometry, material: emissive, modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 4, 0, 0, 1], label: "emissive-box" }];
  const pmrem = createPmremGenerator({ faceSize: 64 });
  const centre = (environment: PrefilteredEnvironment, level: number, face: number): number[] => {
    const mip = environment.readMip(level);
    const offset = ((mip.faceSize >> 1) * mip.faceSize + (mip.faceSize >> 1)) * 4;
    return Array.from(mip.faces[face]!.slice(offset, offset + 3));
  };
  const summarize = (environment: PrefilteredEnvironment) => ({
    source: environment.source, faceSize: environment.faceSize, mipCount: environment.mipCount,
    sharp: [0, 1, 2, 3, 4, 5].map((face) => centre(environment, 0, face)),
    rough: [0, 1, 2, 3, 4, 5].map((face) => centre(environment, environment.mipCount - 1, face))
  });
  const out: Record<string, unknown> = { backend: renderer.device.kind };
  try {
    const capture = () => pmrem.fromSceneAsync(renderer, items, { near: 0.1, far: 50, generation: 1 });
    const later = await capture();
    out.async = summarize(later);
    later.dispose();
    const repeated = await capture();
    out.repeated = summarize(repeated);
    repeated.dispose();
    out.diagnostics = pmrem.diagnostics;
  } catch (error) { out.asyncError = error instanceof Error ? `${(error as { code?: string }).code ?? ""} ${error.message}` : String(error); }
  try {
    const now = pmrem.fromScene(renderer, items, { near: 0.1, far: 50 });
    out.sync = summarize(now);
    out.totalDiagnostics = pmrem.diagnostics;
    now.dispose();
  } catch (error) { out.syncError = (error as { code?: string }).code ?? String(error); }
  out.targetsAlive = (renderer.device.getDiagnostics() as { renderTargets?: number }).renderTargets ?? null;
  pmrem.dispose();
  renderer.dispose();
  canvas.remove();
  return out;
}

const base = (): AuraSceneBuilder => scene()
  .background("#000000")
  .camera(camera.perspective({ position: [0, 0, 3.2], target: [0, 0, 0], fov: 40, near: 0.1, far: 20 }));

const sphere = (roughness: number) => primitives.sphere({ name: "ball", material: material.pbr({ color: "#ffffff", metallic: 1, roughness }) });

async function readPresented(app: Pick<ReturnType<typeof createAuraApp>, "screenshotAsync">) {
  if (!app.screenshotAsync) throw new Error("Asynchronous screenshot is unavailable.");
  const shot = await app.screenshotAsync();
  const image = new Image();
  image.src = shot.dataUrl;
  await image.decode();
  const copy = document.createElement("canvas");
  copy.width = shot.width;
  copy.height = shot.height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D context is required to read the presented frame");
  context.drawImage(image, 0, 0);
  return { data: context.getImageData(0, 0, shot.width, shot.height).data, width: shot.width, height: shot.height, dataUrl: shot.dataUrl };
}

async function authoredCubeCapture(): Promise<void> {
  const probePosition = [12, 3, -2] as const;
  const positions = [[4, 0, 0], [-4, 0, 0], [0, 4, 0], [0, -4, 0], [0, 0, 4], [0, 0, -4]] as const;
  const colors = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff"] as const;
  const faceColor = (color: string) => material.basic({ color });
  const reflector = (roughness: number) => material.pbr({
    color: "#ffffff", metallic: 1, roughness, envMap: { cubeCamera: "wall-cube" }
  });
  const stage = document.createElement("canvas");
  stage.width = stage.height = 96;
  document.body.append(stage);
  const authored = base().add(environments.none())
    .add(cameras.cube({ name: "wall-cube", position: probePosition, far: 8, resolution: 16, updateEvery: 2 }))
    .add(primitives.sphere({
      size: 1.4,
      material: reflector(0.05)
    }).runtime({ id: "cube-reflector" }));
  positions.forEach(([x, y, z], index) => {
    const id = `cube-wall-${index}`;
    authored.add(primitives.box({ name: id, size: [1.5, 1.5, 1.5], material: faceColor(colors[index]!) })
      .position(probePosition[0] + x, probePosition[1] + y, probePosition[2] + z).runtime({ id }));
  });
  const samples: number[][][] = [];
  let faceMaxChannels: number[] = [];
  const faceDrawCalls: number[] = [];
  let mipCount = 0;
  let captureDevice: Renderer["device"] | undefined;
  const renderProbeFace = Renderer.prototype.renderProbeFace;
  Renderer.prototype.renderProbeFace = function (...args) {
    const diagnostics = renderProbeFace.apply(this, args);
    if (args[2].label.startsWith("wall-cube-cube-")) {
      captureDevice = this.device;
      faceDrawCalls[args[1]] = diagnostics.drawCalls;
    }
    return diagnostics;
  };
  const original = CubeCameraReflectionCapture.prototype.captureAsync;
  CubeCameraReflectionCapture.prototype.captureAsync = async function (...args) {
    const result = await original.apply(this, args);
    if (result.probe.id === "wall-cube") {
      mipCount = result.texture.mipLevelCount;
      // Filtered cubes are GPU-only. Inspect the published layers before a later capture can replace them.
      const device = captureDevice;
      const layers = this.filteredFaces;
      if (!device?.readRenderTargetPixels || layers?.length !== 6) throw new Error("Missing GPU cube layers or typed readback");
      const faces = await Promise.all(layers.map(async target => {
        const pixels = await device.readRenderTargetPixels!({ target, mipLevel: 0 });
        if (!(pixels instanceof Float32Array) || pixels.length !== target.width * target.height * 4) {
          throw new Error("Expected linear HDR pixels on the filtered cube");
        }
        let maxChannel = 0;
        for (let pixel = 0; pixel < pixels.length; pixel += 4) {
          maxChannel = Math.max(maxChannel, pixels[pixel]!, pixels[pixel + 1]!, pixels[pixel + 2]!);
        }
        const offset = ((target.height >> 1) * target.width + (target.width >> 1)) * 4;
        return { maxChannel: maxChannel * 255, center: Array.from(pixels.subarray(offset, offset + 3), value => value * 255) };
      }));
      faceMaxChannels = faces.map(face => face.maxChannel);
      samples.push(faces.map(face => face.center));
    }
    return result;
  };
  try {
    const app = createAuraApp(stage, {
      scene: authored,
      preserveDrawingBuffer: true,
      autoStart: false,
      resize: false,
      pixelRatio: 1,
      renderer: { backend: "webgpu", allowFallback: false, qualityProfile: "production", output: { toneMapping: "none", dither: false } }
    });
    try {
      await app.ready();
      for (let frame = 0; frame < 7; frame += 1) await app.stepAsync(1 / 60);
      const warmCaptures = samples.length;
      for (let frame = 0; frame < 2 && samples.length === warmCaptures; frame += 1) await app.stepAsync(1 / 60);
      const before = samples.at(-1);
      positions.forEach((_, index) => {
        const wall = app.nodes.get(`cube-wall-${index}`);
        if (!wall) throw new Error(`Missing wall ${index}`);
        wall.setMaterial(faceColor(colors[(index + 1) % colors.length]!));
      });
      // Each screenshotAsync submits one frame and snapshots the full presented canvas.
      // Use it as the render itself: a separate step would advance the two-frame capture cadence.
      const centerPixel = async () => {
        const frame = await readPresented(app);
        if (frame.width !== stage.width || frame.height !== stage.height) throw new Error("Unexpected reflection frame dimensions");
        const center = ((frame.height >> 1) * frame.width + (frame.width >> 1)) * 4;
        if (frame.data[center + 3] !== 255) throw new Error("Missing opaque reflector in presented frame");
        return Array.from(frame.data.subarray(center, center + 3));
      };
      const count = samples.length;
      await app.stepAsync(1 / 60);
      const held = samples.length === count;
      const reflected = await centerPixel();
      if (!held || samples.length !== count + 1 || !before) throw new Error("The cube did not follow its two-frame capture interval");
      app.nodes.require("cube-reflector").setMaterial(reflector(1));
      const roughReflected = await centerPixel();
      if (samples.length !== count + 1) throw new Error("The roughness comparison must use the same cube capture");
      window.__R187_AUTHORED_CUBE__ = {
        backend: String(app.backend),
        samples: [before, samples.at(-1)!],
        faceDrawCalls,
        faceMaxChannels,
        reflected,
        roughReflected,
        mipCount,
        errors: app.diagnostics().errors
      };
    } finally {
      await app.disposeAsync();
    }
  } finally {
    Renderer.prototype.renderProbeFace = renderProbeFace;
    CubeCameraReflectionCapture.prototype.captureAsync = original;
    stage.remove();
  }
}

async function renderCase(id: string, build: () => AuraSceneBuilder): Promise<CaseResult> {
  const stage = document.createElement("canvas");
  stage.width = SIZE;
  stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  const app = createAuraApp(stage, {
    scene: build(), autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  try {
    await app.ready();
    for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
    const frame = await readPresented(app);
    const luminance = (x: number, y: number): number => {
      const offset = (y * frame.width + x) * 4;
      return 0.2126 * frame.data[offset]! + 0.7152 * frame.data[offset + 1]! + 0.0722 * frame.data[offset + 2]!;
    };
    const cx = frame.width >> 1;
    const column = Array.from({ length: frame.height }, (_, y) => Math.round(luminance(cx, y)));
    let sum = 0, count = 0, peak = 0;
    const radius = frame.width * 0.3;
    for (let y = 0; y < frame.height; y += 1) for (let x = 0; x < frame.width; x += 1) {
      if (Math.hypot(x - cx, y - (frame.height >> 1)) > radius) continue;
      const value = luminance(x, y);
      sum += value; count += 1; peak = Math.max(peak, value);
    }
    const columnPeak = Math.max(...column);
    // Sphere radius 1 at distance 3.2 with a 40 degree field of view covers about 0.46 of the half height.
    const half = frame.height / 2, reach = half * 0.46 * 0.85;
    const interior = column.filter((_, y) => Math.abs(y + 0.5 - half) < reach);
    const diagnostics = app.diagnostics();
    return {
      id, backend: String(app.backend), errors: [...diagnostics.errors], warnings: [...diagnostics.warnings], column, mean: sum / count, peak,
      brightRows: columnPeak > 8 ? column.filter((value) => value >= columnPeak / 2).length : 0,
      inner: { max: Math.max(...interior), min: Math.min(...interior) }, dataUrl: frame.dataUrl
    };
  } finally {
    await app.disposeAsync();
    stage.remove();
  }
}

async function main(): Promise<void> {
  const pmrem = environments.pmrem({ faceSize: 128 });
  await pmrem.warmUpAsync();
  const source = stripEquirect();
  const strip: PrefilteredEnvironment = await pmrem.fromEquirectangularAsync(source);
  (await pmrem.fromEquirectangularAsync(source)).dispose();
  const flatHalf = pmrem.fromEquirectangular({ width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(0.5) });
  pmrem.dispose();
  const environment = { diagnostics: pmrem.diagnostics, faceSize: strip.faceSize, mipCount: strip.mipCount, roughness: Array.from({ length: strip.mipCount }, (_, level) => strip.roughnessOfMip(level)) };

  const cases: CaseResult[] = [];
  const run = async (id: string, build: () => AuraSceneBuilder): Promise<void> => {
    try { cases.push(await renderCase(id, build)); }
    catch (error) { cases.push({ id, backend: requested, errors: [], warnings: [], column: [], mean: 0, peak: 0, brightRows: 0, inner: { max: 0, min: 0 }, dataUrl: "", failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) }); }
  };
  // No environment at all: the metal sphere has nothing to reflect.
  await run("none", () => base().add(environments.none()).add(sphere(0.05)));
  await run("smooth", () => base().add(environments.prefiltered(strip)).add(sphere(0.05)));
  await run("medium", () => base().add(environments.prefiltered(strip)).add(sphere(0.45)));
  await run("rough", () => base().add(environments.prefiltered(strip)).add(sphere(1)));
  await run("smooth-half-intensity", () => base().add(environments.prefiltered(strip, { intensity: 0.5 })).add(sphere(0.05)));
  await run("flat", () => base().add(environments.prefiltered(flatHalf)).add(sphere(0.3)));
  // The environment as the visible background: the strip appears behind the sphere.
  await run("background", () => base().add(environments.prefiltered(strip, { background: true })).add(sphere(0.05)));
  // Disposed while a scene still names it: the scene falls back to the neutral room and reports no error.
  strip.dispose();
  await run("disposed", () => base().add(environments.prefiltered(strip)).add(sphere(0.05)));
  flatHalf.dispose();
  let capture: Record<string, unknown>;
  try { capture = await sceneCapture(); } catch (error) { capture = { failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) }; }
  window.__PARITY_S11_PMREM__ = { status: "ready", requested, backend: cases[0]?.backend ?? "none", environment, cases, capture, disposed: [strip.disposed, strip.texture.disposed] };
}

if (new URLSearchParams(location.search).has("cube")) {
  void authoredCubeCapture().catch((error: unknown) => {
    window.__R187_AUTHORED_CUBE__ = { failure: error instanceof Error ? error.stack ?? error.message : String(error) };
  });
} else void main().catch((error: unknown) => {
  window.__PARITY_S11_PMREM__ = { status: "error", error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
});
