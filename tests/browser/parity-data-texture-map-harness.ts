/**
 * three.js r187 parity (s11) harness: `texture.data(...)` in the single channel, two channel, half-float and packed
 * formats used as the colour map of an ordinary unlit material, through the public `@aura3d/engine` entry, on the back
 * end named in the query string (`?backend=webgl2` or `?backend=webgpu`).
 *
 * Each texture is one constant texel value, tone mapping is off, and the material colour is white, so the centre
 * pixel is the sRGB encoding of the texel (missing channels read 0, alpha 1).
 */
import { camera, createAuraApp, material, primitives, scene, texture } from "@aura3d/engine";
import { packR11G11B10F, packRGB10A2 } from "@aura3d/engine/renderer";

const SIZE = 48;
type Rgba = readonly [number, number, number, number];

declare global {
  interface Window { __PARITY_S11_DATA_MAP__?: Record<string, unknown> }
}

const requested = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";
const fill = <T extends { set(values: ArrayLike<number>, offset?: number): void }>(out: T, texel: readonly number[]): T => { for (let i = 0; i < 16; i += 1) out.set(texel, i * texel.length); return out; };

/** 4 x 4 textures of one constant texel each, with the linear RGB a shader reads from them. */
const CASES = [
  { id: "rgba8", linear: [0.5, 0.25, 0.75], make: () => texture.data({ width: 4, height: 4, data: fill(new Uint8Array(64), [128, 64, 191, 255]) }) },
  { id: "r8", linear: [0.5, 0, 0], make: () => texture.data({ width: 4, height: 4, format: "r8", expand: false, data: fill(new Uint8Array(16), [128]) }) },
  { id: "rg8", linear: [0.5, 0.25, 0], make: () => texture.data({ width: 4, height: 4, format: "rg8", data: fill(new Uint8Array(32), [128, 64]) }) },
  { id: "r16f", linear: [0.5, 0, 0], make: () => texture.data({ width: 4, height: 4, format: "r16f", data: fill(new Uint16Array(16), [texture.toHalfFloat(0.5)]) }) },
  { id: "rg16f", linear: [0.5, 0.25, 0], make: () => texture.data({ width: 4, height: 4, format: "rg16f", data: fill(new Uint16Array(32), [0.5, 0.25].map(texture.toHalfFloat)) }) },
  { id: "rgb10a2", linear: [0.5, 0.25, 0.75], make: () => texture.data({ width: 4, height: 4, format: "rgb10a2", data: fill(new Uint32Array(16), [packRGB10A2(0.5, 0.25, 0.75, 1)]) }) },
  { id: "r11f_g11f_b10f", linear: [0.5, 0.25, 0.75], make: () => texture.data({ width: 4, height: 4, format: "r11f_g11f_b10f", data: fill(new Uint32Array(16), [packR11G11B10F(0.5, 0.25, 0.75)]) }) }
] as const;

/** Colour at a horizontal position across the quad (0 = its left edge, 1 = its right edge), on the middle row. */
async function across(app: { screenshotAsync(): Promise<{ readonly dataUrl: string; readonly width: number; readonly height: number }> }, positions: readonly number[]): Promise<Rgba[]> {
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
  // The quad is 1.6 units wide in a view 2 units wide: it spans 10% to 90% of the frame.
  return positions.map((position) => {
    const pixel = context.getImageData(Math.round((0.1 + 0.8 * position) * (shot.width - 1)), shot.height >> 1, 1, 1).data;
    return [pixel[0]!, pixel[1]!, pixel[2]!, pixel[3]!] as const;
  });
}

/** A 4 x 1 image (red, green, blue, white) on a square quad: stretched, then fitted with `texture.cover`. */
async function fitCase(fit: "fill" | "cover"): Promise<Record<string, unknown>> {
  const stage = document.createElement("canvas");
  stage.width = stage.height = 64;
  Object.assign(stage.style, { width: "64px", height: "64px", display: "block" });
  document.body.append(stage);
  const strip = texture.data({ width: 4, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]) });
  strip.minFilter = "nearest";
  strip.magFilter = "nearest";
  if (fit === "cover") texture.cover(strip, 1);
  const app = createAuraApp(stage, {
    scene: scene()
      .background("#000000")
      .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }))
      .add(primitives.plane({ name: "quad", size: [1.6, 1, 1.6], material: material.pbr({ color: "#ffffff", unlit: true, texture: strip }) }).rotate(Math.PI / 2, 0, 0)),
    autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  try {
    await app.ready();
    for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
    return { fit, repeat: strip.repeat, offset: strip.offset, pixels: await across(app, [0.125, 0.875]), errors: [...app.diagnostics().errors] };
  } finally {
    await app.disposeAsync();
    strip.dispose();
    stage.remove();
  }
}

async function centre(app: { screenshotAsync(): Promise<{ readonly dataUrl: string; readonly width: number; readonly height: number }> }): Promise<Rgba> {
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
  const pixel = context.getImageData(shot.width >> 1, shot.height >> 1, 1, 1).data;
  return [pixel[0]!, pixel[1]!, pixel[2]!, pixel[3]!];
}

async function renderCase(entry: (typeof CASES)[number]): Promise<Record<string, unknown>> {
  const stage = document.createElement("canvas");
  stage.width = SIZE;
  stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  const map = entry.make();
  map.minFilter = "nearest";
  map.magFilter = "nearest";
  const app = createAuraApp(stage, {
    scene: scene()
      .background("#000000")
      .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }))
      .add(primitives.plane({ name: "quad", size: [1.6, 1, 1.6], material: material.pbr({ color: "#ffffff", unlit: true, texture: map }) }).rotate(Math.PI / 2, 0, 0)),
    autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  try {
    await app.ready();
    for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
    const diagnostics = app.diagnostics();
    return { id: entry.id, backend: String(app.backend), format: map.texture.format, linear: entry.linear, pixel: await centre(app), errors: [...diagnostics.errors] };
  } finally {
    await app.disposeAsync();
    map.dispose();
    stage.remove();
  }
}

async function main(): Promise<void> {
  const cases: Record<string, unknown>[] = [];
  for (const entry of CASES) {
    try { cases.push(await renderCase(entry)); }
    catch (error) { cases.push({ id: entry.id, backend: requested, linear: entry.linear, failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) }); }
  }
  const fits: Record<string, unknown>[] = [];
  for (const fit of ["fill", "cover"] as const) {
    try { fits.push(await fitCase(fit)); } catch (error) { fits.push({ fit, failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) }); }
  }
  // texture.toDataURL on pixel data, decoded again by the browser.
  const url = texture.toDataURL({ width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) });
  const decoded = new Image();
  decoded.src = url;
  await decoded.decode();
  const check = document.createElement("canvas");
  check.width = decoded.width;
  check.height = decoded.height;
  const checkContext = check.getContext("2d")!;
  checkContext.drawImage(decoded, 0, 0);
  const dataUrl = { prefix: url.slice(0, 22), size: [decoded.width, decoded.height], pixels: Array.from(checkContext.getImageData(0, 0, 2, 1).data) };
  // texture.srgbToLinear on a canvas: a new canvas with the converted pixels; the source canvas is left as it was.
  const source = document.createElement("canvas");
  source.width = 2;
  source.height = 1;
  const sourceContext = source.getContext("2d")!;
  sourceContext.fillStyle = "rgb(188, 128, 0)";
  sourceContext.fillRect(0, 0, 2, 1);
  const converted = texture.srgbToLinear(source);
  const srgbCanvas = {
    isNewCanvas: converted !== source && converted instanceof HTMLCanvasElement, size: [converted.width, converted.height],
    converted: Array.from(converted.getContext("2d")!.getImageData(0, 0, 1, 1).data), source: Array.from(sourceContext.getImageData(0, 0, 1, 1).data)
  };
  window.__PARITY_S11_DATA_MAP__ = { status: "ready", requested, cases, fits, dataUrl, srgbCanvas };
}

void main().catch((error: unknown) => {
  window.__PARITY_S11_DATA_MAP__ = { status: "error", error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
});
