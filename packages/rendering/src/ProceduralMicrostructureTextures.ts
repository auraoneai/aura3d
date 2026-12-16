/**
 * ProceduralMicrostructureTextures.ts — Seamless toroidal PBR surface
 * microstructure generators adapted from MIT-licensed procedural graphics
 * studies (see THIRD_PARTY_NOTICES.md: gokayfem/glsl-studies, Hoskins hash,
 * Quilez Worley/Voronoi edge distance).
 *
 * Every generator is 100% deterministic for (kind, params, seed), wraps
 * toroidally on [0, 1)^2 with zero tiling seams, and outputs linear RGBA8
 * texels targeting normal, roughness, or anisotropy slots on both WebGPU
 * and WebGL2.
 */

import type { ProceduralMaterialParams } from "./ProceduralMaterialTextures.js";

const TAU = Math.PI * 2;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeHashTable(seed: number): (ix: number, iy: number, salt?: number) => number {
  const rand = mulberry32(seed);
  const table = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) table[i] = rand();
  return (ix: number, iy: number, salt = 0) => table[((ix * 73 + iy * 151 + salt * 313) & 1023)];
}

/** Periodic quintic value noise on the unit torus [0, 1)^2. */
function periodicNoise(u: number, v: number, freq: number, hash: (x: number, y: number, s?: number) => number, salt = 0): number {
  const f = Math.max(1, Math.round(freq));
  const x = u * f;
  const y = v * f;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const ux = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const uy = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const wx = (i: number) => ((i % f) + f) % f;
  const a = hash(wx(xi), wx(yi), salt);
  const b = hash(wx(xi + 1), wx(yi), salt);
  const c = hash(wx(xi), wx(yi + 1), salt);
  const d = hash(wx(xi + 1), wx(yi + 1), salt);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm(u: number, v: number, baseFreq: number, octaves: number, hash: (x: number, y: number, s?: number) => number, salt = 0): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = Math.max(1, Math.round(baseFreq));
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, freq, hash, salt + i * 7) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** Anisotropic periodic quintic value noise with independent integer lattice frequencies per axis. */
function periodicNoise2(
  u: number,
  v: number,
  freqU: number,
  freqV: number,
  hash: (x: number, y: number, s?: number) => number,
  salt = 0
): number {
  const fu = Math.max(1, Math.round(freqU));
  const fv = Math.max(1, Math.round(freqV));
  const x = u * fu;
  const y = v * fv;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const ux = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const uy = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const wx = (i: number) => ((i % fu) + fu) % fu;
  const wy = (i: number) => ((i % fv) + fv) % fv;
  const a = hash(wx(xi), wy(yi), salt);
  const b = hash(wx(xi + 1), wy(yi), salt);
  const c = hash(wx(xi), wy(yi + 1), salt);
  const d = hash(wx(xi + 1), wy(yi + 1), salt);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm2(
  u: number,
  v: number,
  baseFreqU: number,
  baseFreqV: number,
  octaves: number,
  hash: (x: number, y: number, s?: number) => number,
  salt = 0
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fu = Math.max(1, Math.round(baseFreqU));
  let fv = Math.max(1, Math.round(baseFreqV));
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise2(u, v, fu, fv, hash, salt + i * 7) * amp;
    norm += amp;
    amp *= 0.5;
    fu *= 2;
    fv *= 2;
  }
  return sum / norm;
}

interface PeriodicVoronoiSample {
  /** Nearest site distance F1. */
  readonly f1: number;
  /** Exact border distance approximation (F2 - F1). */
  readonly edge: number;
  /** Winning cell integer coordinates (wrapped to [0, cells)). */
  readonly cx: number;
  readonly cy: number;
  /** Local vector from nearest site to sample point (in cell units). */
  readonly dx: number;
  readonly dy: number;
}

/** Toroidal 2D Voronoi returning F1, edge separation, cell id, and local offset. */
function periodicVoronoi(
  u: number,
  v: number,
  cells: number,
  jitter: number,
  hash: (x: number, y: number, s?: number) => number,
  salt = 0
): PeriodicVoronoiSample {
  const n = Math.max(2, Math.round(cells));
  const px = u * n;
  const py = v * n;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const wrap = (k: number) => ((k % n) + n) % n;

  let bestD2 = 1e9;
  let secondD2 = 1e9;
  let bestCx = 0;
  let bestCy = 0;
  let bestDx = 0;
  let bestDy = 0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = wrap(ix + ox);
      const cy = wrap(iy + oy);
      const jx = 0.5 + jitter * (hash(cx, cy, salt) - 0.5);
      const jy = 0.5 + jitter * (hash(cx, cy, salt + 1) - 0.5);
      const dx = ox + jx - fx;
      const dy = oy + jy - fy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        secondD2 = bestD2;
        bestD2 = d2;
        bestCx = cx;
        bestCy = cy;
        bestDx = -dx;
        bestDy = -dy;
      } else if (d2 < secondD2) {
        secondD2 = d2;
      }
    }
  }
  const f1 = Math.sqrt(bestD2);
  const f2 = Math.sqrt(secondD2);
  return { f1, edge: f2 - f1, cx: bestCx, cy: bestCy, dx: bestDx, dy: bestDy };
}

/** Convert a toroidal scalar height field [0, 1] into a linear tangent-space RGBA8 normal map. */
function heightToToroidalNormal(height: Float32Array, size: number, gain: number, maxSlope: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
      const l = at(x - 1, y), r = at(x + 1, y);
      const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);
      let gx = ((tr + 2 * r + br) - (tl + 2 * l + bl)) * 0.125 * gain;
      let gy = ((bl + 2 * b + br) - (tl + 2 * t + tr)) * 0.125 * gain;
      const slope = Math.hypot(gx, gy);
      if (slope > maxSlope) {
        const s = maxSlope / slope;
        gx *= s;
        gy *= s;
      }
      const invLen = 1 / Math.hypot(gx, gy, 1);
      const nx = -gx * invLen;
      const ny = -gy * invLen;
      const nz = invLen;
      const i = (y * size + x) * 4;
      out[i] = Math.round((nx * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 1. Metallic car-paint micro-flakes + clearcoat orange-peel normal map.
 * Adapted from `metals/03_metallic_flake_clearcoat_car_paint.glsl` (MIT).
 * Each toroidal Voronoi metallic platelet gets a distinct tilt normal inside
 * its crystal interior, blended with subtle baked-lacquer orange-peel wave.
 */
export function carPaintFlakesNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const scale = Math.max(4, Math.min(128, Math.round(params.scale * 1.2)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.72;
  const hash = makeHashTable((params.seed ?? 303) + 19);
  const peelFreq = Math.max(4, Math.round(scale * 0.18));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cell = periodicVoronoi(u, v, scale, 0.82, hash, 0);
      // Crisp platelet interior vs boundary binder
      const platelet = smoothstep(0.02, 0.12, cell.edge);
      // Random platelet tilt per metallic flake
      const tiltX = (hash(cell.cx, cell.cy, 5) - 0.5) * 2;
      const tiltY = (hash(cell.cx, cell.cy, 6) - 0.5) * 2;
      const flakeGain = (0.14 + 0.24 * contrast) * strength * platelet;
      // Subtle clearcoat orange-peel long-wave modulation
      const peelX = (periodicNoise(u, v, peelFreq, hash, 11) - 0.5) * 0.055 * strength;
      const peelY = (periodicNoise(u, v, peelFreq, hash, 12) - 0.5) * 0.055 * strength;
      let nx = tiltX * flakeGain + peelX;
      let ny = tiltY * flakeGain + peelY;
      const slope = Math.hypot(nx, ny);
      if (slope > 0.44) {
        const s = 0.44 / slope;
        nx *= s;
        ny *= s;
      }
      const invLen = 1 / Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      out[i] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 2. Forged folded bilayer Damascus steel roughness/etch field.
 * Adapted from `metals/14_forged_layered_damascus_billet.glsl` & `materials/19_damascus.glsl` (MIT).
 * Domain-warped folded 1095/15N20 steel laminations + forged hammer dimple distortion.
 * Bright polished nickel-steel ridges sit near low roughness (~0.16); acid-etched
 * high-carbon valleys sit rougher (~0.62) and carve crisp micro-steps in normal slots.
 */
export function damascusSteelRoughness(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const bands = Math.max(4, Math.round(params.scale * 1.1));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.78;
  const hash = makeHashTable((params.seed ?? 1095) + 41);
  const warpFreq = Math.max(2, Math.round(bands * 0.35));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Domain warp simulating hot-forged folded layers + fuller hammer dimples
      const w1 = periodicFbm(u, v, warpFreq, 3, hash, 0);
      const w2 = periodicFbm(u, v, warpFreq, 3, hash, 23);
      const dimple = periodicVoronoi(u, v, Math.max(3, Math.round(warpFreq * 1.4)), 0.74, hash, 51);
      const bowl = Math.max(0, 1 - dimple.f1 * dimple.f1 * 1.85);
      const phase = (u * bands * 0.65 + v * bands * 0.85) + (w1 - 0.5) * 2.8 + (w2 - 0.5) * 1.35 + bowl * 0.65;
      // Sharpened bilayer steel fold profile (bright 15N20 rib vs acid-etched 1095 valley)
      const wave = 0.5 + 0.5 * Math.sin(phase * TAU);
      const etched = smoothstep(0.32 - 0.14 * contrast, 0.68 + 0.14 * contrast, wave);
      const fine = periodicNoise(u, v, bands * 4, hash, 77) * 0.08;
      const rough = clamp01(0.16 + etched * (0.44 + 0.16 * contrast) * strength + fine);
      const byte = Math.round(rough * 255);
      const i = (y * size + x) * 4;
      out[i] = byte;
      out[i + 1] = byte;
      out[i + 2] = byte;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 3. Galvanized zinc crystalline spangle roughness field.
 * Adapted from `metals/02_galvanized_zinc_spangle.glsl` (MIT).
 * Voronoi zinc crystal facets each carry a distinct crystallographic orientation
 * with dendritic striations and crisp inter-crystalline grain seams.
 */
export function galvanizedZincRoughness(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const cells = Math.max(4, Math.min(64, Math.round(params.scale * 1.2)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.75;
  const hash = makeHashTable((params.seed ?? 4778) + 7);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cell = periodicVoronoi(u, v, cells, 0.88, hash, 0);
      const grainTone = hash(cell.cx, cell.cy, 9);
      const theta = hash(cell.cx, cell.cy, 10) * TAU;
      const ca = Math.cos(theta);
      const sa = Math.sin(theta);
      // Dendritic fern growth arms along each crystal's preferred axis
      const along = cell.dx * ca + cell.dy * sa;
      const across = -cell.dx * sa + cell.dy * ca;
      const dendrite = 0.5 + 0.5 * Math.sin(along * 18 + Math.abs(across) * 14);
      const seam = 1 - smoothstep(0.0, 0.075, cell.edge);
      const base = 0.16 + grainTone * 0.42 * contrast + (dendrite - 0.5) * 0.12 * contrast + seam * 0.18;
      const rough = clamp01(0.28 + (base - 0.28) * strength);
      const byte = Math.round(rough * 255);
      const i = (y * size + x) * 4;
      out[i] = byte;
      out[i + 1] = byte;
      out[i + 2] = byte;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 4. Concentric lathe-turned radial brushed aluminum anisotropy field.
 * Adapted from `metals/01_radial_turned_brushed_aluminum.glsl` (MIT).
 * Encodes local tangential brush direction in RG and concentric lathe-cut
 * micro-groove modulation in B. Wraps smoothly on a radial tile cell.
 */
export function radialBrushedAnisotropy(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const rings = Math.max(8, Math.round(params.scale * 1.6));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.68;
  const hash = makeHashTable((params.seed ?? 101) + 33);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const dy = v - 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dx = u - 0.5;
      const r = Math.hypot(dx, dy);
      // Tangential unit vector around tile center (smoothed near edges for toroidal continuity)
      const edgeFade = smoothstep(0.49, 0.36, Math.max(Math.abs(dx), Math.abs(dy)));
      const invR = r > 1e-5 ? 1 / r : 0;
      const tx = (-dy * invR) * edgeFade + (1 - edgeFade);
      const ty = (dx * invR) * edgeFade;
      const tLen = Math.hypot(tx, ty) || 1;
      const groove = 0.5 + 0.5 * Math.sin(r * rings * TAU + periodicNoise(u, v, Math.max(4, Math.round(rings * 0.25)), hash, 0) * 1.4);
      const fine = periodicNoise(u, v, Math.min(128, rings * 2), hash, 5);
      const amp = clamp01(0.5 + ((groove * 0.65 + fine * 0.35) - 0.5) * contrast * strength);
      const i = (y * size + x) * 4;
      out[i] = Math.round(((tx / tLen) * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round(((ty / tLen) * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round(amp * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/** Concentric lathe-turned normal map for `radial-brushed-anisotropy` bound to `normal`. */
export function radialBrushedNormalPixels(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const rings = Math.max(8, Math.round(params.scale * 1.6));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.68;
  const hash = makeHashTable((params.seed ?? 101) + 33);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const dy = v - 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dx = u - 0.5;
      const r = Math.hypot(dx, dy);
      const edgeFade = smoothstep(0.495, 0.38, Math.max(Math.abs(dx), Math.abs(dy)));
      const groove = 0.5 + 0.5 * Math.sin(r * rings * TAU);
      const harmonic = 0.5 + 0.5 * Math.sin(r * rings * 2 * TAU + 1.1);
      const chatter = periodicNoise(u, v, Math.min(64, Math.max(4, Math.round(rings * 0.5))), hash, 7);
      height[y * size + x] = 0.5 + ((groove * 0.55 + harmonic * 0.25 + chatter * 0.2) - 0.5) * edgeFade * contrast;
    }
  }
  return heightToToroidalNormal(height, size, (4.5 + 3.5 * contrast) * strength * (size / 512), 0.32);
}

/** Concentric lathe-turned roughness map for `radial-brushed-anisotropy` bound to `roughnessMap`. */
export function radialBrushedRoughnessPixels(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const rings = Math.max(8, Math.round(params.scale * 1.6));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.68;
  const hash = makeHashTable((params.seed ?? 101) + 33);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const dy = v - 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dx = u - 0.5;
      const r = Math.hypot(dx, dy);
      const edgeFade = smoothstep(0.495, 0.38, Math.max(Math.abs(dx), Math.abs(dy)));
      const groove = 0.5 + 0.5 * Math.sin(r * rings * TAU);
      const micro = periodicNoise(u, v, Math.min(64, Math.max(6, Math.round(rings * 0.6))), hash, 13);
      const val = clamp01(0.24 + ((groove * 0.6 + micro * 0.4) - 0.5) * 0.32 * contrast * strength * edgeFade);
      const byte = Math.round(val * 255);
      const i = (y * size + x) * 4;
      out[i] = byte;
      out[i + 1] = byte;
      out[i + 2] = byte;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 5. Baked industrial powder-coat orange-peel normal map.
 * Adapted from `metals/06_powder_coat_orange_peel_texture.glsl` (MIT).
 * Smooth dual-band thermoplastic dimple undulation + fine satin polymer grain.
 */
export function powderCoatNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const baseFreq = Math.max(6, Math.min(64, Math.round(params.scale * 1.4)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.65;
  const hash = makeHashTable((params.seed ?? 606) + 17);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const peelCoarse = periodicFbm(u, v, baseFreq, 2, hash, 0);
      const peelFine = periodicNoise(u, v, baseFreq * 3, hash, 19);
      // Soft rounded orange-peel dimples
      const rounded = smoothstep(0.18, 0.82, peelCoarse);
      height[y * size + x] = rounded * 0.72 + peelFine * 0.28;
    }
  }
  return heightToToroidalNormal(height, size, (5.5 + 4.5 * contrast) * strength * (size / 512), 0.34);
}

/**
 * 6. Sand-cast foundry iron stipple normal map.
 * Adapted from `metals/05_sand_cast_iron_stipple_and_parting_line.glsl` (MIT).
 * Dense casting-sand grain stipple + subtle scattered foundry micro-pits.
 */
export function castIronNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const baseFreq = Math.max(8, Math.min(64, Math.round(params.scale * 1.8)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.74;
  const hash = makeHashTable((params.seed ?? 505) + 29);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = periodicFbm(u, v, baseFreq, 3, hash, 0);
      const sand = periodicVoronoi(u, v, Math.min(64, baseFreq * 2), 0.85, hash, 17);
      const pitNoise = periodicNoise(u, v, Math.max(4, Math.round(baseFreq * 0.5)), hash, 37);
      const pit = smoothstep(0.76, 0.94, pitNoise) * (1 - smoothstep(0.0, 0.32, sand.f1));
      height[y * size + x] = clamp01(0.55 * grain + 0.35 * smoothstep(0.0, 0.45, sand.f1) - 0.38 * pit);
    }
  }
  return heightToToroidalNormal(height, size, (9 + 6 * contrast) * strength * (size / 512), 0.46);
}

/**
 * 7. Pebbled organic tooled leather normal map.
 * Adapted from `materials/animated/15_leather.glsl` (MIT).
 * Rounded Voronoi dermis pebbles separated by creased natural hide valleys.
 */
export function tooledLeatherNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const cells = Math.max(6, Math.min(64, Math.round(params.scale * 1.3)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.76;
  const hash = makeHashTable((params.seed ?? 1515) + 53);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Subtle domain warp breaks straight polygon borders into organic skin creases
      const wx = (periodicNoise(u, v, Math.max(3, Math.round(cells * 0.35)), hash, 2) - 0.5) * 0.04;
      const wy = (periodicNoise(u, v, Math.max(3, Math.round(cells * 0.35)), hash, 3) - 0.5) * 0.04;
      const uu = (u + wx + 1) % 1;
      const vv = (v + wy + 1) % 1;
      const cell = periodicVoronoi(uu, vv, cells, 0.86, hash, 10);
      // Rounded dome pebble with crisp valley crease along cell edge
      const crease = smoothstep(0.0, 0.16, cell.edge);
      const dome = Math.sqrt(Math.max(0, 1 - Math.min(1, cell.f1 * 1.15) * Math.min(1, cell.f1 * 1.15)));
      const fine = periodicNoise(u, v, Math.min(96, cells * 3), hash, 41) * 0.09;
      height[y * size + x] = clamp01(crease * (0.45 + 0.48 * dome) + fine);
    }
  }
  return heightToToroidalNormal(height, size, (9 + 6 * contrast) * strength * (size / 512), 0.48);
}

/**
 * 8. Crushed stone asphalt aggregate & weathered tar normal map.
 * Adapted from `urban/01_asphalt_aggregate_and_tar_crack.glsl` (MIT).
 * Multi-scale Worley crushed mineral stones embedded in compacted bitumen.
 */
export function asphaltAggregateNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const coarse = Math.max(8, Math.min(64, Math.round(params.scale * 1.5)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.72;
  const hash = makeHashTable((params.seed ?? 808) + 61);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const stoneA = periodicVoronoi(u, v, coarse, 0.9, hash, 0);
      const stoneB = periodicVoronoi(u, v, Math.min(96, coarse * 2), 0.9, hash, 19);
      const pebbleA = smoothstep(0.03, 0.22, stoneA.edge) * (0.55 + 0.45 * hash(stoneA.cx, stoneA.cy, 7));
      const pebbleB = smoothstep(0.02, 0.2, stoneB.edge) * (0.5 + 0.5 * hash(stoneB.cx, stoneB.cy, 8));
      const binder = periodicFbm(u, v, Math.max(4, Math.round(coarse * 0.3)), 3, hash, 31);
      // Hairline weathered bitumen seam
      const crackField = Math.abs(periodicFbm(u, v, Math.max(2, Math.round(coarse * 0.2)), 3, hash, 47) - 0.5);
      const crack = 1 - smoothstep(0.0, 0.024, crackField);
      height[y * size + x] = clamp01(0.48 * pebbleA + 0.28 * pebbleB + 0.24 * binder - 0.34 * crack);
    }
  }
  return heightToToroidalNormal(height, size, (8 + 5.5 * contrast) * strength * (size / 512), 0.44);
}

/**
 * 9. Oxidized verdigris copper / weathered patina roughness mask.
 * Adapted from `wear/05_copper_verdigris_runoff.glsl` (MIT).
 * Separates smooth burnished metal islands (~0.18 roughness) from layered
 * matte porous verdigris mineral crusts (~0.88 roughness) with vertical runoff streaks.
 */
export function verdigrisPatinaRoughness(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const baseFreq = Math.max(3, Math.min(32, Math.round(params.scale * 0.8)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.78;
  const hash = makeHashTable((params.seed ?? 5055) + 71);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Anisotropic vertical runoff dose + mottled oxidation pitting
      const streak = periodicFbm(u, v * 0.5, baseFreq * 2, 3, hash, 0);
      const cloud = periodicFbm(u, v, baseFreq, 4, hash, 17);
      const pit = periodicNoise(u, v, Math.min(96, baseFreq * 6), hash, 33);
      const dose = cloud * 0.58 + streak * 0.42;
      const patina = smoothstep(0.46 - 0.12 * contrast, 0.62 + 0.08 * contrast, dose + 0.08 * (pit - 0.5));
      const salt = smoothstep(0.64, 0.84, dose + 0.14 * (pit - 0.5));
      const rough = clamp01(0.18 + (patina * 0.58 + salt * 0.18 + pit * 0.08) * strength);
      const byte = Math.round(rough * 255);
      const i = (y * size + x) * 4;
      out[i] = byte;
      out[i + 1] = byte;
      out[i + 2] = byte;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 10. 2x2 diagonal twill carbon fiber weave normal map with anisotropic yarn crowning.
 * Exact 4-tow periodicity on [0, 1)^2 ensures zero tiling seams under repeat sampling.
 */
export function carbonFiberTwillNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const periods = Math.max(2, Math.min(24, Math.round(params.scale * 0.55)));
  const tows = periods * 4;
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.85;
  const hash = makeHashTable((params.seed ?? 2202) + 83);
  const wrapTow = (k: number) => ((k % tows) + tows) % tows;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const gy = v * tows + 0.5;
    const iy = Math.floor(gy);
    const fy = gy - iy;
    const iyW = wrapTow(iy);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const gx = u * tows + 0.5;
      const ix = Math.floor(gx);
      const fx = gx - ix;
      const ixW = wrapTow(ix);
      // 2x2 diagonal twill: phase 0,1 = horizontal warp float; phase 2,3 = vertical weft float
      const phase = (((ixW + iyW) % 4) + 4) % 4;
      let crown: number;
      let filament: number;
      if (phase < 2) {
        const alongSpan = (phase + fx) * 0.5;
        const arch = Math.sin(alongSpan * Math.PI);
        const cross = Math.pow(Math.max(0, Math.sin(fy * Math.PI)), 0.55);
        const bundlePhase = hash(iyW, 0, 3) * TAU;
        filament = Math.sin(fy * TAU * 3 + bundlePhase) * 0.022 * cross;
        crown = cross * (0.34 + 0.66 * arch);
      } else {
        const alongSpan = (phase - 2 + fy) * 0.5;
        const arch = Math.sin(alongSpan * Math.PI);
        const cross = Math.pow(Math.max(0, Math.sin(fx * Math.PI)), 0.55);
        const bundlePhase = hash(ixW, 0, 9) * TAU;
        filament = Math.sin(fx * TAU * 3 + bundlePhase) * 0.022 * cross;
        crown = cross * (0.34 + 0.66 * arch);
      }
      const micro = (periodicNoise(u, v, Math.min(128, tows * 2), hash, 17) - 0.5) * 0.04;
      height[y * size + x] = clamp01(0.14 + 0.78 * crown + filament + micro);
    }
  }
  return heightToToroidalNormal(height, size, (7.5 + 5.5 * contrast) * strength * (size / 512), 0.44);
}

/**
 * 11. Alternating orthogonal 45-degree raised steel diamond-plate tread normal map.
 * Uses an even checkerboard cell count so orthogonal tread parity wraps toroidally.
 */
export function diamondPlateNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const cells = Math.max(2, Math.min(32, Math.round(params.scale * 0.45) * 2));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.9;
  const hash = makeHashTable((params.seed ?? 4545) + 97);
  const invSqrt2 = Math.SQRT1_2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const gy = v * cells;
    const iy = Math.floor(gy);
    const fy = gy - iy - 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const gx = u * cells;
      const ix = Math.floor(gx);
      const fx = gx - ix - 0.5;
      const parity = ((ix + iy) & 1) === 0;
      const lx = parity ? (fx + fy) * invSqrt2 : (fx - fy) * invSqrt2;
      const ly = parity ? (-fx + fy) * invSqrt2 : (fx + fy) * invSqrt2;
      // Tapered steel lozenge (almond) completely contained inside [-0.5, 0.5]^2
      const ax = Math.abs(lx) / 0.37;
      const ay = Math.abs(ly) / 0.115;
      const lozenge = ax * ax + ay * (1 + 0.65 * ax);
      const bevel = 1 - smoothstep(0.55, 1.0, lozenge);
      const crown = (1 - smoothstep(0.0, 0.95, lozenge)) * 0.28;
      const deckGrain = (periodicFbm(u, v, Math.min(64, cells * 2), 2, hash, 5) - 0.5) * 0.05;
      height[y * size + x] = clamp01(0.14 + 0.78 * clamp01(bevel * 0.78 + crown) + deckGrain);
    }
  }
  return heightToToroidalNormal(height, size, (9.5 + 6.5 * contrast) * strength * (size / 512), 0.48);
}

/**
 * 12. Running-bond half-offset brick masonry normal map with recessed mortar seams
 * and per-brick surface roughness/tilt variation.
 */
export function brickMasonryNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const rows = Math.max(4, Math.min(32, Math.round(params.scale * 0.8) * 2));
  const cols = Math.max(2, Math.round(rows * 0.5));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.85;
  const hash = makeHashTable((params.seed ?? 3108) + 109);
  const mortarU = 0.045;
  const mortarV = 0.09;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const rowF = v * rows + 0.5;
    const row = Math.floor(rowF);
    const fv = rowF - row;
    const rowW = ((row % rows) + rows) % rows;
    const stagger = (rowW & 1) === 1 ? 0.5 : 0;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Offset by +0.25 so neither even (0.25) nor staggered odd (0.75) courses split a mortar joint on u = 0.
      const colF = u * cols + stagger + 0.25;
      const col = Math.floor(colF);
      const fu = colF - col;
      const colW = ((col % cols) + cols) % cols;

      const edgeWobble = (periodicNoise(u, v, Math.min(64, rows * 2), hash, 13) - 0.5) * 0.014;
      const du = Math.min(fu, 1 - fu) + edgeWobble * 0.5;
      const dv = Math.min(fv, 1 - fv) + edgeWobble;
      const bevelU = smoothstep(mortarU * 0.5, mortarU * 1.45, du);
      const bevelV = smoothstep(mortarV * 0.5, mortarV * 1.45, dv);
      const brickMask = bevelU * bevelV;

      const brickDepth = 0.72 + 0.14 * hash(colW, rowW, 1);
      const tiltX = (hash(colW, rowW, 2) - 0.5) * 0.09;
      const tiltY = (hash(colW, rowW, 3) - 0.5) * 0.09;
      const tilt = tiltX * (fu - 0.5) + tiltY * (fv - 0.5);
      const clayAmp = 0.07 + 0.09 * hash(colW, rowW, 4);
      const clay = (periodicFbm(u, v, Math.min(64, rows * 3), 3, hash, 29) - 0.5) * clayAmp;
      const mortar = 0.14 + 0.10 * periodicNoise(u, v, Math.min(96, rows * 6), hash, 43);

      height[y * size + x] = clamp01(mortar * (1 - brickMask) + (brickDepth + tilt + clay) * brickMask);
    }
  }
  return heightToToroidalNormal(height, size, (9.0 + 6.5 * contrast) * strength * (size / 512), 0.48);
}

/**
 * 13. Clean grid ceramic tile normal map with subtle chamfered grout joints
 * and gentle kiln-glaze waviness.
 */
export function ceramicTileNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const tiles = Math.max(2, Math.min(32, Math.round(params.scale)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.8;
  const hash = makeHashTable((params.seed ?? 7411) + 127);
  const groutHalf = 0.018;
  const chamfer = 0.052;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const gy = v * tiles + 0.5;
    const iy = ((Math.floor(gy) % tiles) + tiles) % tiles;
    const fy = gy - Math.floor(gy);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const gx = u * tiles + 0.5;
      const ix = ((Math.floor(gx) % tiles) + tiles) % tiles;
      const fx = gx - Math.floor(gx);

      const du = Math.min(fx, 1 - fx);
      const dv = Math.min(fy, 1 - fy);
      const bevelU = smoothstep(groutHalf, groutHalf + chamfer, du);
      const bevelV = smoothstep(groutHalf, groutHalf + chamfer, dv);
      const tileFace = bevelU * bevelV;

      const tileLift = 0.78 + 0.05 * hash(ix, iy, 1);
      const pillow = Math.sin(fx * Math.PI) * Math.sin(fy * Math.PI) * 0.055;
      const glazeWave = (periodicFbm(u, v, Math.min(64, Math.max(4, tiles * 2)), 2, hash, 17) - 0.5) * 0.045;
      const groutBed = 0.16 + 0.05 * periodicNoise(u, v, Math.min(96, tiles * 6), hash, 31);

      height[y * size + x] = clamp01(groutBed * (1 - tileFace) + (tileLift + pillow + glazeWave) * tileFace);
    }
  }
  return heightToToroidalNormal(height, size, (7.5 + 5.0 * contrast) * strength * (size / 512), 0.42);
}

/**
 * 14. Multi-octave domain-warped periodic calcite marble vein roughness map:
 * crisp glossy base with micro-rough mineral seams.
 */
export function marbleVeinRoughness(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const baseFreq = Math.max(2, Math.min(16, Math.round(params.scale)));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.88;
  const hash = makeHashTable((params.seed ?? 9182) + 139);
  const primaryPow = 7 + 5 * contrast;
  const secondaryPow = 10 + 4 * contrast;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wx = (periodicFbm(u, v, baseFreq, 4, hash, 0) - 0.5) * 0.36;
      const wy = (periodicFbm(u, v, baseFreq, 4, hash, 19) - 0.5) * 0.36;
      const u2 = ((u + wx) % 1 + 1) % 1;
      const v2 = ((v + wy) % 1 + 1) % 1;
      const fineWarp = (periodicFbm(u2, v2, baseFreq * 2, 3, hash, 41) - 0.5) * 0.22;

      const veinCoord1 = u * baseFreq + v * baseFreq + (wx + wy) * baseFreq * 1.45 + fineWarp * baseFreq;
      const veinCoord2 = u * (baseFreq * 2) - v * baseFreq + (wy - wx) * baseFreq * 1.8 + fineWarp * baseFreq * 1.3;
      const vPrimary = Math.pow(Math.max(0, 1 - Math.abs(Math.sin(veinCoord1 * Math.PI))), primaryPow);
      const vSecondary = Math.pow(Math.max(0, 1 - Math.abs(Math.sin(veinCoord2 * Math.PI))), secondaryPow) * 0.65;
      const veins = clamp01(vPrimary + vSecondary);

      const cloud = periodicFbm(u, v, baseFreq * 2, 3, hash, 67);
      const micro = periodicNoise(u, v, Math.min(96, baseFreq * 8), hash, 83);
      const rough = clamp01(0.10 + (cloud - 0.5) * 0.06 + veins * (0.42 + 0.24 * contrast) * strength + micro * 0.03);
      const byte = Math.round(rough * 255);
      const i = (y * size + x) * 4;
      out[i] = byte;
      out[i + 1] = byte;
      out[i + 2] = byte;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 15. Multi-scale Voronoi speckled terrazzo aggregate stone chips in honed cement matrix.
 */
export function terrazzoAggregateRoughness(size: number, params: ProceduralMaterialParams): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const cellsA = Math.max(4, Math.min(48, Math.round(params.scale * 1.4)));
  const cellsB = Math.max(6, Math.min(64, cellsA * 2));
  const cellsC = Math.max(8, Math.min(96, cellsA * 3));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.85;
  const hash = makeHashTable((params.seed ?? 6247) + 151);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cA = periodicVoronoi(u, v, cellsA, 0.88, hash, 0);
      const cB = periodicVoronoi(u, v, cellsB, 0.88, hash, 20);
      const cC = periodicVoronoi(u, v, cellsC, 0.9, hash, 40);

      let val = 0.56 + 0.12 * periodicFbm(u, v, Math.min(64, cellsA * 2), 3, hash, 71);

      if (hash(cC.cx, cC.cy, 47) > 0.6) {
        const maskC = 1 - smoothstep(0.18, 0.24, cC.f1);
        const roughC = 0.14 + 0.22 * hash(cC.cx, cC.cy, 49);
        val = val * (1 - maskC) + roughC * maskC;
      }
      if (hash(cB.cx, cB.cy, 27) > 0.48) {
        const sizeB = 0.22 + 0.18 * hash(cB.cx, cB.cy, 28);
        const maskB = (1 - smoothstep(sizeB - 0.03, sizeB + 0.02, cB.f1)) * smoothstep(0.02, 0.08, cB.edge);
        const roughB = 0.10 + 0.30 * hash(cB.cx, cB.cy, 29);
        val = val * (1 - maskB) + roughB * maskB;
      }
      if (hash(cA.cx, cA.cy, 7) > 0.42) {
        const sizeA = 0.24 + 0.20 * hash(cA.cx, cA.cy, 8);
        const maskA = (1 - smoothstep(sizeA - 0.03, sizeA + 0.02, cA.f1)) * smoothstep(0.02, 0.08, cA.edge);
        const roughA = 0.12 + 0.28 * hash(cA.cx, cA.cy, 9);
        val = val * (1 - maskA) + roughA * maskA;
      }

      const rough = clamp01(0.42 + (val - 0.42) * (0.55 + 0.65 * contrast) * strength);
      const byte = Math.round(rough * 255);
      const i = (y * size + x) * 4;
      out[i] = byte;
      out[i + 1] = byte;
      out[i + 2] = byte;
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * 16. Crisp over/under warp-and-weft woven textile normal relief.
 */
export function wovenFabricNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const threads = Math.max(4, Math.min(64, Math.round(params.scale * 0.8) * 2));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.75;
  const hash = makeHashTable((params.seed ?? 4112) + 167);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const gy = v * threads + 0.5;
    const iy = ((Math.floor(gy) % threads) + threads) % threads;
    const fy = gy - Math.floor(gy);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const gx = u * threads + 0.5;
      const ix = ((Math.floor(gx) % threads) + threads) % threads;
      const fx = gx - Math.floor(gx);

      const warpOver = ((ix + iy) & 1) === 0;
      const warpCross = Math.pow(Math.max(0, Math.sin(fx * Math.PI)), 0.65);
      const weftCross = Math.pow(Math.max(0, Math.sin(fy * Math.PI)), 0.65);
      const warpWave = warpOver ? (0.46 + 0.54 * Math.sin(fy * Math.PI)) : (0.16 + 0.24 * (1 - Math.sin(fy * Math.PI)));
      const weftWave = !warpOver ? (0.46 + 0.54 * Math.sin(fx * Math.PI)) : (0.16 + 0.24 * (1 - Math.sin(fx * Math.PI)));
      const hWarp = warpCross * warpWave;
      const hWeft = weftCross * weftWave;

      const twist = 0.045 * Math.sin((warpOver ? fy * 4 + fx * 2 : fx * 4 + fy * 2) * TAU);
      const slub = (periodicNoise(u, v, Math.min(96, threads * 2), hash, 11) - 0.5) * 0.08;
      height[y * size + x] = clamp01(Math.max(hWarp, hWeft) * 0.88 + twist + slub + 0.06);
    }
  }
  return heightToToroidalNormal(height, size, (8.0 + 5.5 * contrast) * strength * (size / 512), 0.44);
}

/**
 * 17. Deep vertical periodic domain-warped tree bark furrows and ridges normal map.
 */
export function treeBarkNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const freqU = Math.max(4, Math.min(40, Math.round(params.scale * 2.2)));
  const freqV = Math.max(2, Math.min(16, Math.round(params.scale * 0.55)));
  const warpFreqU = Math.max(2, Math.round(freqU * 0.3));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.85;
  const hash = makeHashTable((params.seed ?? 5291) + 179);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warpU = (periodicFbm2(u, v, warpFreqU, freqV, 3, hash, 0) - 0.5) * 0.16;
      const warpV = (periodicFbm2(u, v, warpFreqU, freqV, 2, hash, 19) - 0.5) * 0.06;
      const uu = ((u + warpU) % 1 + 1) % 1;
      const vv = ((v + warpV) % 1 + 1) % 1;

      const ridge = 1 - Math.abs(2 * periodicFbm2(uu, vv, freqU, freqV, 3, hash, 37) - 1);
      const meander = (periodicNoise2(u, v, Math.max(2, Math.round(freqU * 0.5)), freqV, hash, 53) - 0.5) * 2.2;
      const furrowWave = Math.abs(Math.sin(uu * freqU * Math.PI + meander));
      const furrow = smoothstep(0.08, 0.58, furrowWave);
      const plates = periodicFbm2(uu, vv, Math.min(96, freqU * 2), Math.min(64, freqV * 4), 2, hash, 71);

      height[y * size + x] = clamp01(furrow * (0.38 + 0.45 * ridge + 0.17 * plates));
    }
  }
  return heightToToroidalNormal(height, size, (10.5 + 7.0 * contrast) * strength * (size / 512), 0.5);
}

/**
 * 18. Asymmetric wind-sculpted aeolian sand ripples normal map with fine micro-grain speckle.
 */
export function sandRipplesNormal(size: number, params: ProceduralMaterialParams): Uint8Array {
  const height = new Float32Array(size * size);
  const ripples = Math.max(3, Math.min(36, Math.round(params.scale * 1.4)));
  const meanderFreq = Math.max(2, Math.round(ripples * 0.25));
  const bifurFreq = Math.max(2, Math.round(ripples * 0.5));
  const grainFreqA = Math.min(128, Math.max(32, ripples * 8));
  const grainFreqB = Math.min(128, Math.max(48, ripples * 12));
  const strength = clamp01(params.strength);
  const contrast = params.contrast ?? 0.78;
  const hash = makeHashTable((params.seed ?? 8364) + 193);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const meander = (periodicFbm(u, v, meanderFreq, 3, hash, 0) - 0.5) * 1.15;
      const bifurcation = (periodicNoise(u, v, bifurFreq, hash, 17) - 0.5) * 0.35;
      const phi = TAU * (u * ripples + meander * 0.45 + bifurcation * 0.2);
      // Asymmetric aeolian profile: gentle windward stoss ramp + steeper lee slip-face
      const wave = 0.5 + 0.36 * Math.sin(phi) + 0.13 * Math.sin(2 * phi - 0.45) + 0.045 * Math.sin(3 * phi - 0.9);
      const crossUndulation = (periodicFbm(u, v, bifurFreq, 2, hash, 31) - 0.5) * 0.08;
      const microA = (periodicNoise(u, v, grainFreqA, hash, 59) - 0.5) * 0.11;
      const microB = (periodicNoise(u, v, grainFreqB, hash, 73) - 0.5) * 0.06;
      height[y * size + x] = clamp01(wave * 0.84 + crossUndulation + microA + microB + 0.08);
    }
  }
  return heightToToroidalNormal(height, size, (7.5 + 5.5 * contrast) * strength * (size / 512), 0.42);
}
