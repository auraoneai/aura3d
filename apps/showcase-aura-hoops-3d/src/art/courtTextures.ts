// Procedural gloss-lacquered maple basketball hardwood PBR maps (`texture.canvas`).
// Returns null safely when no DOM exists (Node unit tests / headless art-direction audits).
import { texture } from "@aura3d/engine";

type Handle = ReturnType<typeof texture.canvas>;

const hasDom = (): boolean => typeof document !== "undefined" && typeof document.createElement === "function";
const cache = new Map<string, Handle | null>();

function cached(key: string, build: () => Handle | null): Handle | null {
  if (cache.has(key)) return cache.get(key) ?? null;
  let handle: Handle | null = null;
  if (hasDom()) {
    try { handle = build(); } catch { handle = null; }
  }
  cache.set(key, handle);
  return handle;
}

function canvas2d(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  return { canvas, ctx };
}

function handleOf(
  canvas: HTMLCanvasElement,
  colorSpace: "srgb" | "linear",
  repeat: readonly [number, number]
): Handle {
  const handle = texture.canvas({ canvas, colorSpace, flipY: false });
  handle.wrapS = "repeat";
  handle.wrapT = "repeat";
  handle.repeat = repeat;
  handle.anisotropy = 16;
  return handle;
}

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const wx = (v: number) => ((v % periodX) + periodX) % periodX;
  const wy = (v: number) => ((v % periodY) + periodY) % periodY;
  const a = hash(wx(xi), wy(yi), seed);
  const b = hash(wx(xi + 1), wy(yi), seed);
  const c = hash(wx(xi), wy(yi + 1), seed);
  const d = hash(wx(xi + 1), wy(yi + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, px: number, py: number, seed: number, octaves = 3): number {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * f, y * f, px * f, py * f, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function hexToLinear(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean;
  const n = Number.parseInt(full, 16);
  const toLin = (byte: number): number => {
    const c = (byte & 0xff) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [toLin(n >> 16), toLin(n >> 8), toLin(n)];
}

function linearToByte(v: number): number {
  const c = clamp01(v);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp01(s) * 255);
}

interface MapleGeometryField {
  readonly size: number;
  readonly tone: Float32Array;
  readonly grain: Float32Array;
  readonly seam: Float32Array;
  readonly rough: Float32Array;
}

let cachedField: MapleGeometryField | null = null;

/** Precomputes a tileable 512x512 NBA-grade northern hard maple strip field (24 narrow strips, staggered butt joints). */
function getMapleField(): MapleGeometryField {
  if (cachedField) return cachedField;
  const size = 512;
  const strips = 24;
  const sw = size / strips;
  const tone = new Float32Array(size * size);
  const grain = new Float32Array(size * size);
  const seam = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const strip = Math.floor(x / sw);
      const localX = x - strip * sw;
      const offset = hash(strip, 3, 101) * size;
      const along = (y + offset) % size;
      const boardLen = size / 2;
      const plank = Math.floor(along / boardLen);
      const localY = along - plank * boardLen;

      // Authentic northern maple board variation (warm blonde sapwood to golden-honey heartwood)
      const boardSeed = hash(strip * 13 + 7, plank * 19 + 5, 211);
      const boardTone = 0.78 + boardSeed * 0.36;

      // Flowing longitudinal maple grain + subtle cathedral figure
      const warp = fbm(localX / 9, along / 58, 16, 16, strip * 7 + plank * 11 + 17, 3) * 4.5;
      const ring = 0.5 + 0.5 * Math.sin(((localX + warp) / 3.4) * Math.PI * 2);
      const fine = fbm(x / 6, y / 44, 64, 16, 53, 2);
      const gVal = 0.88 + ring * 0.14 + (fine - 0.5) * 0.08;

      // Crisp micro-bevel seams between tongue-and-groove maple strips and staggered butt joints
      const edgeX = Math.min(localX, sw - localX);
      const edgeY = Math.min(localY, boardLen - localY);
      const sx = clamp01((edgeX - 0.35) / 1.15);
      const sy = clamp01((edgeY - 0.35) / 1.05);
      const seamMask = sx * sy;

      // Normalized roughness multiplier (multiplied by material.roughness ~0.21 -> effective 0.16-0.21 across boards,
      // slightly rougher along tongue-and-groove micro-seams).
      const boardRough = 0.78 + hash(strip, plank, 307) * 0.18 + (1 - ring) * 0.04;
      const finalRough = boardRough * seamMask + 1.0 * (1 - seamMask);

      const idx = y * size + x;
      tone[idx] = boardTone;
      grain[idx] = gVal;
      seam[idx] = seamMask;
      rough[idx] = clamp01(finalRough);
    }
  }
  cachedField = { size, tone, grain, seam, rough };
  return cachedField;
}

export interface MapleCourtTextureSet {
  readonly color: Handle;
  readonly normal: Handle;
  readonly roughness: Handle;
}

/**
 * Gloss-lacquered northern maple hardwood PBR maps for basketball courts.
 * `repeat` scales the 512 px tile across the court plane (e.g. `[4.2, 3.6]` for a 15.4 m x 13 m half-court).
 */
export function mapleCourtMaps(
  baseHex = "#d8a363",
  repeat: readonly [number, number] = [4.2, 3.6]
): MapleCourtTextureSet | null {
  const repKey = `${repeat[0].toFixed(2)}x${repeat[1].toFixed(2)}`;
  const color = cached(`maple-color|${baseHex}|${repKey}`, () => {
    const field = getMapleField();
    const { size } = field;
    const base = hexToLinear(baseHex);
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      const k = field.tone[i]! * field.grain[i]!;
      const s = 0.62 + 0.38 * field.seam[i]!;
      // Slight warm honey saturation shift on darker heartwood boards
      const warmShift = 1 + (1 - clamp01(field.tone[i]!)) * 0.16;
      const r = base[0] * k * warmShift * s;
      const g = base[1] * k * (0.97 + 0.03 * field.tone[i]!) * s;
      const b = base[2] * k * (0.92 + 0.08 * field.tone[i]!) * s;
      const o = i * 4;
      img.data[o] = linearToByte(r);
      img.data[o + 1] = linearToByte(g);
      img.data[o + 2] = linearToByte(b);
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", repeat);
  });

  const normal = cached(`maple-normal|${repKey}`, () => {
    const field = getMapleField();
    const { size } = field;
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    const heightAt = (x: number, y: number): number => {
      const ix = ((x % size) + size) % size;
      const iy = ((y % size) + size) % size;
      const idx = iy * size + ix;
      return field.seam[idx]! * 0.8 + (field.grain[idx]! - 0.9) * 0.35;
    };
    const strength = 1.65;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dx = (heightAt(x + 1, y) - heightAt(x - 1, y)) * strength;
        const dy = (heightAt(x, y + 1) - heightAt(x, y - 1)) * strength;
        const len = Math.hypot(dx, dy, 1);
        const o = (y * size + x) * 4;
        img.data[o] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
        img.data[o + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
        img.data[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "linear", repeat);
  });

  const roughness = cached(`maple-rough|${repKey}`, () => {
    const field = getMapleField();
    const { size } = field;
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      // Stored in G channel (and R/B for monochrome compatibility); material.roughness = 1.0 multiplies it directly.
      const byte = Math.round(clamp01(field.rough[i]!) * 255);
      const o = i * 4;
      img.data[o] = byte;
      img.data[o + 1] = byte;
      img.data[o + 2] = byte;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "linear", repeat);
  });

  return color && normal && roughness ? { color, normal, roughness } : null;
}

/**
 * Stained / painted maple lane & center circle texture: preserves the plank seams and subtle wood grain
 * underneath a rich gloss-lacquered polyurethane stain (just like pro broadcast NBA arena paint).
 */
export function stainedMapleColorMap(
  paintHex: string,
  repeat: readonly [number, number] = [1.4, 1.6]
): Handle | null {
  const repKey = `${repeat[0].toFixed(2)}x${repeat[1].toFixed(2)}`;
  return cached(`stained-maple|${paintHex}|${repKey}`, () => {
    const field = getMapleField();
    const { size } = field;
    const base = hexToLinear(paintHex);
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i += 1) {
      const k = 0.88 + (field.tone[i]! - 0.9) * 0.24 + (field.grain[i]! - 0.95) * 0.22;
      const s = 0.78 + 0.22 * field.seam[i]!;
      const o = i * 4;
      img.data[o] = linearToByte(base[0] * k * s);
      img.data[o + 1] = linearToByte(base[1] * k * s);
      img.data[o + 2] = linearToByte(base[2] * k * s);
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", repeat);
  });
}
