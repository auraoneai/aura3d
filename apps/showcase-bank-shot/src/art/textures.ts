// Bank Shot procedural surface maps: live `texture.canvas` handles drawn once per page (canvas textures build
// mipmaps, so nap, grain and planks stay calm at distance). Every builder returns null without a DOM (the headless
// art-direction test) and the scene falls back to plain colour on the same materials.
import { texture } from "@aura3d/engine";

type Handle = ReturnType<typeof texture.canvas>;
type Wrap = "repeat" | "clamp";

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

function handleOf(canvas: HTMLCanvasElement, colorSpace: "srgb" | "linear", wrap: Wrap, repeat: readonly [number, number] = [1, 1], rotation = 0): Handle {
  const handle = texture.canvas({ canvas, colorSpace, flipY: false });
  handle.wrapS = wrap;
  handle.wrapT = wrap;
  handle.repeat = repeat;
  handle.rotation = rotation;
  handle.anisotropy = 8;
  return handle;
}

// ---- deterministic noise ---------------------------------------------------------
function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
/** Tileable value noise on a `period` lattice. */
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (v: number) => ((v % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x: number, y: number, period: number, seed: number, octaves = 4): number {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * f, y * f, period * f, seed + i * 17) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Tangent-space normal map from a tileable height field (linear RGB). */
function normalFromHeight(size: number, height: (x: number, y: number) => number, strength: number): HTMLCanvasElement {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) h[y * size + x] = height(x, y);
  const { canvas, ctx } = canvas2d(size, size);
  const img = ctx.createImageData(size, size);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((-dx / len * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((-dy / len * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function mix(a: readonly number[], b: readonly number[], t: number): [number, number, number] {
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

// ---- baize ---------------------------------------------------------------------------
/**
 * Championship worsted-wool microfiber velvet billiard baize maps (`color`, `normal`, `roughness`):
 * directional brushed nap + fine diagonal twill weave + subtle blue-chalk dust scuffs & rack-spot wear marks.
 */
export function baizeMaps(
  tileMetres = 0.62,
  napMetres = 0.11
): { readonly color: Handle; readonly normal: Handle; readonly roughness: Handle } | null {
  const color = cached(`baize-color|${tileMetres}`, () => {
    const size = 256;
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const mottle = fbm(x / 32, y / 32, 8, 11, 4);
        const brushTrack = fbm(x / 64, y / 10, 4, 15, 3);
        const fibre = hash(x, y, 5) * 0.45 + valueNoise(x / 2, y / 6, 128, 7) * 0.55;
        const twill = 0.5 + 0.5 * Math.sin((x + y * 1.5) * 1.05);
        // Subtle blue-white billiard chalk dust flecks & gentle worn nap trails
        const chalkField = fbm(x / 22, y / 22, 12, 31, 3);
        const chalkSpeck = Math.max(0, (chalkField - 0.66) * 2.4) * (0.45 + 0.55 * hash(x, y, 37));
        const baseLuma = 0.80 + mottle * 0.12 + (brushTrack - 0.5) * 0.08 + (fibre - 0.5) * 0.06 + (twill - 0.5) * 0.025;
        const r = clamp01(baseLuma * 0.94 + chalkSpeck * 0.11);
        const g = clamp01(baseLuma * 1.01 + chalkSpeck * 0.15);
        const b = clamp01(baseLuma * 0.96 + chalkSpeck * 0.24);
        const i = (y * size + x) * 4;
        img.data[i] = Math.round(r * 255);
        img.data[i + 1] = Math.round(g * 255);
        img.data[i + 2] = Math.round(b * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "repeat", [1 / tileMetres, 1 / tileMetres]);
  });
  const normal = cached(`baize-normal|${napMetres}`, () => {
    const size = 256;
    // Directional worsted wool nap stretched along the table's long axis + crisp twill micro-weave
    const canvas = normalFromHeight(
      size,
      (x, y) =>
        valueNoise(x / 1.4, y / 5.2, Math.round(256 / 1.4), 21) * 0.58 +
        valueNoise(x / 3.5, y / 3.5, 73, 23) * 0.34 +
        Math.sin((x + y * 1.5) * 1.2) * 0.08,
      2.1
    );
    return handleOf(canvas, "linear", "repeat", [1 / napMetres, 1 / napMetres]);
  });
  const roughness = cached(`baize-rough|${tileMetres}`, () => {
    const size = 256;
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const mottle = fbm(x / 28, y / 28, 9, 43, 3);
        const chalk = Math.max(0, (fbm(x / 22, y / 22, 12, 31, 3) - 0.64) * 2.2);
        const rVal = clamp01(0.76 + (mottle - 0.5) * 0.14 + chalk * 0.18);
        const byte = Math.round(rVal * 255);
        const i = (y * size + x) * 4;
        img.data[i] = byte;
        img.data[i + 1] = byte;
        img.data[i + 2] = byte;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "linear", "repeat", [1 / tileMetres, 1 / tileMetres]);
  });
  return color && normal && roughness ? { color, normal, roughness } : null;
}

// ---- walnut ------------------------------------------------------------------------
// Linear-light mahogany-walnut tones: deep heartwood streaks through rich warm mahogany to golden amber figure.
const WALNUT_DARK = [0.048, 0.017, 0.008];
const WALNUT_MID = [0.135, 0.052, 0.022];
const WALNUT_LIGHT = [0.255, 0.105, 0.042];

function walnutCanvas(width: number, height: number, seed: number): HTMLCanvasElement {
  const { canvas, ctx } = canvas2d(width, height);
  const img = ctx.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Grain runs along u: flowing growth rings warped by low-frequency noise, plus long pores and figure.
      const warp = fbm(x / 140, y / 40, width / 140, seed, 3) * 26 + Math.sin(x / 95 + seed) * 6;
      const ring = (y + warp) / 7.5;
      const band = 0.5 + 0.5 * Math.sin(ring * Math.PI * 2 + fbm(x / 60, y / 12, width / 60, seed + 3, 2) * 3);
      const figure = fbm(x / 220, y / 60, width / 220, seed + 9, 3);
      const pore = hash(Math.floor(x / 6), y, seed + 1) > 0.93 ? 0.55 : 1;
      const t = clamp01(0.18 + band * 0.42 + (figure - 0.5) * 0.5);
      let c = t < 0.5 ? mix(WALNUT_DARK, WALNUT_MID, t * 2) : mix(WALNUT_MID, WALNUT_LIGHT, (t - 0.5) * 2);
      c = c.map((v) => v * (0.92 + hash(x, y, seed + 2) * 0.08) * pore) as [number, number, number];
      const i = (y * width + x) * 4;
      img.data[i] = Math.round(clamp01(Math.pow(c[0], 1 / 2.2)) * 255);
      img.data[i + 1] = Math.round(clamp01(Math.pow(c[1], 1 / 2.2)) * 255);
      img.data[i + 2] = Math.round(clamp01(Math.pow(c[2], 1 / 2.2)) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Figured walnut (sRGB, carries the full wood colour: pair with a white lacquer). `metresPerTile` maps uv-in-metres
 * surfaces (extrudes); `rotation` turns the grain a quarter for rails that run along z.
 */
let walnutSource: HTMLCanvasElement | null = null;
export function walnutMap(key: string, repeat: readonly [number, number], rotation = 0): Handle | null {
  return cached(`walnut|${key}`, () => {
    walnutSource ??= walnutCanvas(1024, 256, 41);
    return handleOf(walnutSource, "srgb", "repeat", repeat, rotation);
  });
}

// ---- leather -------------------------------------------------------------------------
export function leatherMap(): Handle | null {
  return cached("leather", () => {
    const size = 256;
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const grain = fbm(x / 6, y / 6, size / 6, 61, 3);
        const crease = Math.abs(valueNoise(x / 18, y / 18, size / 18, 63) - 0.5) < 0.04 ? 0.7 : 1;
        const v = (0.55 + grain * 0.45) * crease;
        const i = (y * size + x) * 4;
        img.data[i] = Math.round(v * 92); img.data[i + 1] = Math.round(v * 56); img.data[i + 2] = Math.round(v * 34); img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "repeat", [3, 2]);
  });
}

// ---- floor boards ------------------------------------------------------------------
/** Dark oak strip floor: 8 boards across one tile, staggered butt joints. */
export function floorBoardMap(repeat: readonly [number, number]): Handle | null {
  return cached(`floor|${repeat.join("x")}`, () => {
    const size = 1024;
    const boards = 8;
    const bw = size / boards;
    const { canvas, ctx } = canvas2d(size, size);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const board = Math.floor(x / bw);
        const offset = hash(board, 0, 71) * size;
        const along = (y + offset) % size;
        const plank = Math.floor(along / (size / 2));
        const tone = 0.75 + hash(board, plank, 73) * 0.4;
        const local = x - board * bw;
        const warp = fbm(local / 30, along / 90, 32, board * 7 + plank, 3) * 18;
        const ring = 0.5 + 0.5 * Math.sin(((local + warp) / 5.5) * Math.PI * 2);
        const seam = local < 2 || local > bw - 2 || along % (size / 2) < 2 ? 0.35 : 1;
        const t = clamp01(0.3 + ring * 0.35 + (hash(x, y, 77) - 0.5) * 0.08);
        const c = mix([0.095, 0.056, 0.03], [0.26, 0.155, 0.085], t).map((v) => v * tone * seam);
        const i = (y * size + x) * 4;
        img.data[i] = Math.round(clamp01(Math.pow(c[0]!, 1 / 2.2)) * 255);
        img.data[i + 1] = Math.round(clamp01(Math.pow(c[1]!, 1 / 2.2)) * 255);
        img.data[i + 2] = Math.round(clamp01(Math.pow(c[2]!, 1 / 2.2)) * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "repeat", repeat);
  });
}

// ---- brick -------------------------------------------------------------------------
export function brickMap(repeat: readonly [number, number]): Handle | null {
  return cached(`brick|${repeat.join("x")}`, () => {
    const w = 512, h = 512, rows = 8, cols = 4;
    const bh = h / rows, bwid = w / cols;
    const { canvas, ctx } = canvas2d(w, h);
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y += 1) {
      const row = Math.floor(y / bh);
      for (let x = 0; x < w; x += 1) {
        const shift = row % 2 === 0 ? 0 : bwid / 2;
        const col = Math.floor(((x + shift) % w) / bwid);
        const lx = (x + shift) % bwid, ly = y % bh;
        const mortar = lx < 5 || ly < 5;
        const tone = 0.7 + hash(col, row, 81) * 0.45;
        const grit = fbm(x / 7, y / 7, w / 7, 83, 3);
        const c = mortar ? [0.085, 0.072, 0.064].map((v) => v * (0.8 + grit * 0.4)) : [0.33, 0.13, 0.078].map((v) => v * tone * (0.78 + grit * 0.42));
        const i = (y * w + x) * 4;
        img.data[i] = Math.round(clamp01(Math.pow(c[0]!, 1 / 2.2)) * 255);
        img.data[i + 1] = Math.round(clamp01(Math.pow(c[1]!, 1 / 2.2)) * 255);
        img.data[i + 2] = Math.round(clamp01(Math.pow(c[2]!, 1 / 2.2)) * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "repeat", repeat);
  });
}

// ---- rug -----------------------------------------------------------------------------
/** Geometric hall runner: burgundy field, navy border with brass-gold rules and a lozenge medallion. No lettering. */
export function rugMap(): Handle | null {
  return cached("rug", () => {
    const w = 1024, h = 704;
    const { canvas, ctx } = canvas2d(w, h);
    ctx.fillStyle = "#1b2032";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#5a161b";
    ctx.fillRect(70, 70, w - 140, h - 140);
    ctx.strokeStyle = "#a8803c";
    ctx.lineWidth = 6;
    ctx.strokeRect(46, 46, w - 92, h - 92);
    ctx.lineWidth = 3;
    ctx.strokeRect(78, 78, w - 156, h - 156);
    // border chevrons
    ctx.fillStyle = "#8a6a32";
    for (let x = 90; x < w - 90; x += 36) {
      for (const y of [22, h - 22]) {
        ctx.beginPath(); ctx.moveTo(x, y - 9); ctx.lineTo(x + 12, y); ctx.lineTo(x, y + 9); ctx.lineTo(x - 12, y); ctx.closePath(); ctx.fill();
      }
    }
    for (let y = 90; y < h - 90; y += 36) {
      for (const x of [22, w - 22]) {
        ctx.beginPath(); ctx.moveTo(x - 9, y); ctx.lineTo(x, y + 12); ctx.lineTo(x + 9, y); ctx.lineTo(x, y - 12); ctx.closePath(); ctx.fill();
      }
    }
    // central lozenge medallion
    const cx = w / 2, cy = h / 2;
    const lozenge = (rx: number, ry: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.moveTo(cx - rx, cy); ctx.lineTo(cx, cy - ry); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx, cy + ry); ctx.closePath(); ctx.fill();
    };
    lozenge(300, 210, "#a8803c");
    lozenge(288, 198, "#1b2032");
    lozenge(220, 150, "#6d1d22");
    lozenge(120, 82, "#a8803c");
    lozenge(108, 70, "#1b2032");
    // corner spandrels
    ctx.fillStyle = "#3a1216";
    for (const [x, y] of [[70, 70], [w - 70, 70], [70, h - 70], [w - 70, h - 70]] as const) {
      ctx.beginPath(); ctx.arc(x, y, 90, 0, Math.PI * 2); ctx.fill();
    }
    // woven texture noise
    const img = ctx.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const k = 0.82 + hash(x, y, 91) * 0.12 + ((x + y) % 4 < 2 ? 0.04 : 0) + fbm(x / 40, y / 40, 32, 93, 2) * 0.1;
      img.data[i] = Math.round(img.data[i]! * k); img.data[i + 1] = Math.round(img.data[i + 1]! * k); img.data[i + 2] = Math.round(img.data[i + 2]! * k);
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "clamp");
  });
}

// ---- lamp diffuser -------------------------------------------------------------------
/**
 * Opal diffuser behind a brass egg-crate louvre (sRGB, used as both base and emissive map): warm hot centre falling to
 * amber at the ends, a soft inner-edge glow, and thin dark louvre bars so the underside reads as a lit fixture.
 */
export function diffuserMap(): Handle | null {
  return cached("lamp-diffuser", () => {
    const w = 1024, h = 256;
    const { canvas, ctx } = canvas2d(w, h);
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const u = x / (w - 1) - 0.5, v = y / (h - 1) - 0.5;
        const centre = Math.exp(-(u * u) / 0.09 - (v * v) / 0.18);
        const edge = Math.min(0.5 - Math.abs(u), 0.5 - Math.abs(v));
        const rim = Math.exp(-edge / 0.05);
        const cellX = x % 64, cellY = y % 64;
        const louvre = cellX < 4 || cellY < 4 ? 0.28 : 1;
        const mottle = 0.94 + fbm(x / 24, y / 24, w / 24, 101, 3) * 0.12;
        const k = clamp01((0.38 + centre * 0.62) * (1 - rim * 0.55) * louvre * mottle);
        const c = mix([0.36, 0.17, 0.05], [1, 0.86, 0.6], k);
        const i = (y * w + x) * 4;
        img.data[i] = Math.round(clamp01(c[0] * k + 0.02) * 255);
        img.data[i + 1] = Math.round(clamp01(c[1] * k + 0.01) * 255);
        img.data[i + 2] = Math.round(clamp01(c[2] * k) * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "clamp");
  });
}

/** Reeded opal glass for the lamp's lit skirt: fine vertical flutes with a soft highlight on each, warm amber body. */
export function reededGlassMap(): Handle | null {
  return cached("lamp-reeded-glass", () => {
    const w = 512, h = 64;
    const { canvas, ctx } = canvas2d(w, h);
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const flute = (x % 8) / 8;
        const crest = Math.pow(Math.sin(flute * Math.PI), 2.5);
        const k = clamp01(0.42 + crest * 0.5 + (fbm(x / 16, y / 16, w / 16, 107, 2) - 0.5) * 0.1);
        const c = mix([0.45, 0.24, 0.08], [1, 0.9, 0.68], k);
        const i = (y * w + x) * 4;
        img.data[i] = Math.round(clamp01(c[0] * k) * 255);
        img.data[i + 1] = Math.round(clamp01(c[1] * k) * 255);
        img.data[i + 2] = Math.round(clamp01(c[2] * k) * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return handleOf(canvas, "srgb", "repeat", [8, 1]);
  });
}

// ---- billiard balls ------------------------------------------------------------------
/** Standard set hues, by number (9-15 reuse 1-7 as stripes). */
export const BALL_HUES: Readonly<Record<number, string>> = {
  1: "#f5be0b", 2: "#164ec2", 3: "#d41e1c", 4: "#57268c", 5: "#f56c0f", 6: "#0b753b", 7: "#7e1c22", 8: "#090a0d"
};
export const BALL_IVORY = "#f6efe0";

/**
 * Equirectangular ball skin for the engine's uv sphere (u runs around +Y, v from pole to pole): solid or stripe body
 * and two ivory number roundels on the equator, digits mirrored because u winds clockwise seen from outside.
 */
export function ballMap(number: number): Handle | null {
  return cached(`ball|${number}`, () => {
    const w = 1024, h = 512;
    const { canvas, ctx } = canvas2d(w, h);
    const hue = BALL_HUES[number > 8 ? number - 8 : number] ?? "#ffffff";
    if (number > 8) {
      ctx.fillStyle = BALL_IVORY;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = hue;
      // stripe band covers latitudes +-32 degrees
      ctx.fillRect(0, h * (0.5 - 32 / 180), w, h * (64 / 180));
    } else {
      ctx.fillStyle = hue;
      ctx.fillRect(0, 0, w, h);
    }
    const radius = h * 0.115;
    for (const cx of [w * 0.25, w * 0.75]) {
      ctx.save();
      ctx.translate(cx, h / 2);
      ctx.fillStyle = BALL_IVORY;
      ctx.beginPath(); ctx.ellipse(0, 0, radius, radius, 0, 0, Math.PI * 2); ctx.fill();
      ctx.scale(-1, 1);
      ctx.fillStyle = "#111111";
      ctx.font = `bold ${Math.round(radius * (number > 9 ? 1.05 : 1.3))}px Georgia, "Times New Roman", serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(number), 0, radius * 0.06);
      if (number === 6 || number === 9) {
        ctx.fillRect(-radius * 0.32, radius * 0.62, radius * 0.64, radius * 0.09);
      }
      ctx.restore();
    }
    return handleOf(canvas, "srgb", "clamp");
  });
}
