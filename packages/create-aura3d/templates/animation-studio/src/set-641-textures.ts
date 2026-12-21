/**
 * set-641-textures.ts — deterministic procedural RGBA8 textures, TextureBindings,
 * sculpted P3N3T4T2 geometries, and physical material helpers for Aura3D 6.4.1 sets.
 *
 * Clean-room invariant: imports rendering/scene primitives strictly from
 * `@aura3d/engine/renderer` and `@aura3d/engine/scene` (never standalone packages).
 */

import {
  AnimationToonMaterial,
  Geometry,
  IndexBuffer,
  PBRMaterial,
  Sampler,
  Texture,
  TextureBinding,
  TexturedPBRMaterial,
  VertexBuffer,
  VertexFormat,
  type RenderMaterial
} from "@aura3d/engine/renderer";
import { composeMat4, quatFromEuler, type Mat4 } from "@aura3d/engine/scene";
import type { DioramaArchetype, SetMaterialFamily, Vec3, Vec4 } from "./episode-document";

export type ProceduralTextureKind =
  | "clover"
  | "moon-clover"
  | "oak-planks"
  | "terracotta"
  | "subway-tile"
  | "concrete-damp"
  | "galvanized-zinc"
  | "walnut-wood"
  | "brushed-metal"
  | "earth-surface"
  | "saturn-rings"
  | "mars-surface"
  | "accretion-disc"
  | "nebula-sky"
  | "relief-terrain"
  | "bump-micro";

export interface ProceduralTextureAsset {
  readonly texture: Texture;
  readonly sampler: Sampler;
  readonly binding: TextureBinding;
}

export function mulberry32(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hash2(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed | 0, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2(x: number, y: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise2(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return norm > 0 ? sum / norm : 0.5;
}

const textureCache = new Map<string, ProceduralTextureAsset>();

function sampleTexel(kind: ProceduralTextureKind, u: number, v: number, seed: number): [number, number, number] {
  const n1 = fbm2(u * 8, v * 8, seed, 3);
  const n2 = fbm2(u * 18 + 3.1, v * 18 + 7.4, seed + 19, 2);
  switch (kind) {
    case "clover": {
      const m = n1 * 0.65 + n2 * 0.35;
      return [0.09 + m * 0.13, 0.24 + m * 0.22, 0.06 + m * 0.09];
    }
    case "moon-clover": {
      const m = n1 * 0.6 + n2 * 0.4;
      return [0.02 + m * 0.045, 0.085 + m * 0.13, 0.1 + m * 0.14];
    }
    case "oak-planks": {
      const plankY = (v * 8) % 1;
      const row = Math.floor(v * 8);
      const seamX = ((u * 2 + (row % 2) * 0.5) % 1) < 0.012 || plankY < 0.025;
      const grain = fbm2(u * 32, v * 5 + row * 1.7, seed, 3);
      const shade = seamX ? 0.58 : 0.8 + grain * 0.22;
      return [0.48 * shade, 0.33 * shade, 0.19 * shade];
    }
    case "terracotta": {
      const gx = (u * 6) % 1;
      const gy = (v * 6) % 1;
      const grout = gx < 0.028 || gy < 0.028;
      const tileTint = hash2(Math.floor(u * 6), Math.floor(v * 6), seed) * 0.09;
      if (grout) return [0.34, 0.32, 0.3];
      return [0.5 + tileTint + n2 * 0.05, 0.39 + tileTint * 0.7 + n2 * 0.04, 0.32 + tileTint * 0.5 + n2 * 0.04];
    }
    case "subway-tile": {
      const row = Math.floor(v * 20);
      const gx = ((u * 10 + (row % 2) * 0.5) % 1);
      const gy = (v * 20) % 1;
      if (gx < 0.025 || gy < 0.055) return [0.62, 0.63, 0.64];
      const glaze = 0.88 + n2 * 0.07;
      return [0.86 * glaze, 0.87 * glaze, 0.85 * glaze];
    }
    case "concrete-damp": {
      const puddle = smoothstepRange(0.55, 0.78, n1);
      const base = (0.22 + n2 * 0.06) * (1 - puddle * 0.22);
      return [base, base * 1.01, base * 1.03];
    }
    case "galvanized-zinc": {
      const rib = 0.5 + 0.5 * Math.sin(v * Math.PI * 36);
      const seam = ((v * 6) % 1) < 0.03 ? 0.65 : 1.0;
      const spangle = fbm2(u * 28, v * 28, seed + 5, 2);
      const lum = (0.42 + rib * 0.14 + spangle * 0.06) * seam;
      return [lum * 0.94, lum * 0.97, lum * 1.02];
    }
    case "walnut-wood": {
      const ring = 0.5 + 0.5 * Math.sin((u * 14 + n1 * 4.5) * Math.PI);
      const grain = 0.68 + ring * 0.22 + n2 * 0.08;
      return [0.25 * grain, 0.15 * grain, 0.09 * grain];
    }
    case "brushed-metal": {
      const streak = fbm2(u * 2.5, v * 48, seed + 11, 2);
      const lum = 0.44 + streak * 0.11;
      return [lum * 0.94, lum * 0.97, lum * 1.03];
    }
    case "earth-surface": {
      const lat = Math.abs(v - 0.5) * 2;
      const land = fbm2(u * 6, v * 4, seed + 31, 4);
      const clouds = smoothstepRange(0.56, 0.78, fbm2(u * 10 + 1.9, v * 7, seed + 71, 3));
      let r = 0.05;
      let g = 0.19 + n2 * 0.08;
      let b = 0.46 + n1 * 0.16;
      if (lat > 0.84) {
        r = 0.88; g = 0.92; b = 0.96;
      } else if (land > 0.52) {
        const arid = smoothstepRange(0.55, 0.82, n2) * (1 - lat);
        r = 0.16 + arid * 0.42;
        g = 0.38 + arid * 0.14;
        b = 0.14 + arid * 0.08;
      }
      return [r + (0.95 - r) * clouds * 0.72, g + (0.97 - g) * clouds * 0.72, b + (1 - b) * clouds * 0.72];
    }
    case "saturn-rings": {
      const cassini = u > 0.58 && u < 0.65 ? 0.18 : 1;
      const band = 0.55 + 0.3 * Math.sin(u * 52) + 0.15 * Math.cos(u * 130);
      const k = clamp01(band * cassini);
      return [0.86 * k, 0.78 * k, 0.64 * k];
    }
    case "mars-surface": {
      const lat = Math.abs(v - 0.5) * 2;
      if (lat > 0.89) return [0.9, 0.88, 0.86];
      const canyon = smoothstepRange(0.32, 0.72, n1);
      return [0.46 + canyon * 0.34, 0.2 + canyon * 0.18, 0.11 + canyon * 0.1];
    }
    case "accretion-disc": {
      const heat = Math.pow(clamp01(1 - u), 1.35);
      const doppler = 0.72 + 0.28 * Math.sin(v * Math.PI * 2);
      const swirl = 0.78 + 0.22 * fbm2(u * 16, v * 12, seed + 43, 3);
      const k = clamp01((0.28 + heat * 0.9) * doppler * swirl);
      return [clamp01(k * 1.15), clamp01(k * 0.72 + heat * 0.32), clamp01(heat * heat * 0.85)];
    }
    case "nebula-sky": {
      const neb = smoothstepRange(0.35, 0.78, n1);
      const star = hash2(Math.floor(u * 64), Math.floor(v * 64), seed + 88) > 0.988 ? 0.85 : 0;
      return [
        clamp01(0.02 + neb * 0.18 + star),
        clamp01(0.03 + neb * 0.12 + n2 * 0.08 + star),
        clamp01(0.07 + neb * 0.28 + star)
      ];
    }
    case "relief-terrain": {
      const h = fbm2(u * 5, v * 5, seed + 61, 4);
      const contour = Math.abs(((h * 10) % 1) - 0.5) < 0.045 ? 0.82 : 1;
      if (h < 0.36) return [0.16 * contour, 0.32 * contour, 0.42 * contour];
      if (h < 0.62) return [0.28 * contour, 0.38 * contour, 0.22 * contour];
      if (h < 0.8) return [0.46 * contour, 0.42 * contour, 0.35 * contour];
      return [0.76 * contour, 0.74 * contour, 0.72 * contour];
    }
    case "bump-micro": {
      const g = clamp01(0.35 + n1 * 0.45 + n2 * 0.2);
      return [g, g, g];
    }
  }
}

function smoothstepRange(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function getProceduralTexture(kind: ProceduralTextureKind, seed = 1001): ProceduralTextureAsset {
  const key = `${kind}:${seed}`;
  const cached = textureCache.get(key);
  if (cached) return cached;
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const isLinear = kind === "bump-micro";
  for (let y = 0; y < size; y += 1) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const [r, g, b] = sampleTexel(kind, u, v, seed);
      const i = (y * size + x) * 4;
      data[i] = Math.round(clamp01(r) * 255);
      data[i + 1] = Math.round(clamp01(g) * 255);
      data[i + 2] = Math.round(clamp01(b) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new Texture({
    width: size,
    height: size,
    colorSpace: isLinear ? "linear" : "srgb",
    colorRole: isLinear ? "data" : "color",
    label: `set641-${kind}-${seed}`,
    data
  });
  const sampler = new Sampler({
    minFilter: "linear",
    magFilter: "linear",
    addressU: kind === "saturn-rings" || kind === "accretion-disc" ? "clamp-to-edge" : "repeat",
    addressV: "repeat"
  });
  const binding = new TextureBinding({
    name: isLinear ? "u_bumpTexture" : "u_baseColorTexture",
    texture,
    sampler,
    expectedColorSpace: isLinear ? "linear" : "srgb",
    expectedDimension: "2d",
    required: false
  });
  const asset: ProceduralTextureAsset = { texture, sampler, binding };
  textureCache.set(key, asset);
  return asset;
}

export function buildMeshP3N3T4T2(
  positions: readonly number[],
  normals: readonly number[],
  uvs: readonly number[],
  indices: readonly number[]
): Geometry {
  const vertexCount = Math.floor(positions.length / 3);
  const vb = new VertexBuffer(VertexFormat.P3N3T4T2, vertexCount);
  for (let i = 0; i < vertexCount; i += 1) {
    const px = Number.isFinite(positions[i * 3]) ? positions[i * 3]! : 0;
    const py = Number.isFinite(positions[i * 3 + 1]) ? positions[i * 3 + 1]! : 0;
    const pz = Number.isFinite(positions[i * 3 + 2]) ? positions[i * 3 + 2]! : 0;
    const rx = Number.isFinite(normals[i * 3]) ? normals[i * 3]! : 0;
    const ry = Number.isFinite(normals[i * 3 + 1]) ? normals[i * 3 + 1]! : 1;
    const rz = Number.isFinite(normals[i * 3 + 2]) ? normals[i * 3 + 2]! : 0;
    const nLen = Math.hypot(rx, ry, rz);
    const nx = nLen > 1e-6 ? rx / nLen : 0;
    const ny = nLen > 1e-6 ? ry / nLen : 1;
    const nz = nLen > 1e-6 ? rz / nLen : 0;
    const ux = Math.abs(ny) < 0.9 ? -nz : 1;
    const uz = Math.abs(ny) < 0.9 ? nx : 0;
    const tLen = Math.hypot(ux, uz) || 1;
    const u = Number.isFinite(uvs[i * 2]) ? uvs[i * 2]! : 0;
    const v = Number.isFinite(uvs[i * 2 + 1]) ? uvs[i * 2 + 1]! : 0;
    vb.setAttribute(i, "position", [px, py, pz]);
    vb.setAttribute(i, "normal", [nx, ny, nz]);
    vb.setAttribute(i, "tangent", [ux / tLen, 0, uz / tLen, 1]);
    vb.setAttribute(i, "uv", [u, v]);
  }
  return new Geometry(vb, new IndexBuffer(indices, vertexCount));
}

const geomCache = new Map<string, Geometry>();

function cachedGeom(key: string, build: () => Geometry): Geometry {
  let g = geomCache.get(key);
  if (!g) {
    g = build();
    geomCache.set(key, g);
  }
  return g;
}

export interface SharedPrimitives {
  readonly box: Geometry;
  readonly sphere: Geometry;
  readonly cylinder: Geometry;
  readonly cone: Geometry;
  readonly torus: Geometry;
  readonly plane: Geometry;
}

export function getPrimitives(): SharedPrimitives {
  return {
    box: cachedGeom("prim:box", () => Geometry.texturedCube(1)),
    sphere: cachedGeom("prim:sphere", () => Geometry.uvSphere(0.5, 28, 18, { textured: true })),
    cylinder: cachedGeom("prim:cyl", () => Geometry.cylinder({ radius: 0.5, height: 1, segments: 24, capped: true, textured: true })),
    cone: cachedGeom("prim:cone", () => Geometry.cone({ radiusBottom: 0.5, height: 1, segments: 20, capped: true, textured: true })),
    torus: cachedGeom("prim:torus", () => Geometry.torus({ radius: 0.5, tube: 0.045, radialSegments: 48, tubularSegments: 12, textured: true })),
    plane: cachedGeom("prim:plane", () => Geometry.litPlane({ orientation: "xz", widthSegments: 8, heightSegments: 8, textured: true }))
  };
}

/** Tiled XZ plane geometry with clean Cartesian UVs repeated `repeatX x repeatZ` times. */
export function getTiledPlaneGeom(repeatX = 6, repeatZ = 6): Geometry {
  return cachedGeom(`plane:tile:${repeatX}x${repeatZ}`, () => {
    const seg = 8;
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= seg; j += 1) {
      const v = j / seg;
      for (let i = 0; i <= seg; i += 1) {
        const u = i / seg;
        pos.push(u - 0.5, 0, v - 0.5);
        norm.push(0, 1, 0);
        uv.push(u * repeatX, v * repeatZ);
      }
    }
    const stride = seg + 1;
    for (let j = 0; j < seg; j += 1) {
      for (let i = 0; i < seg; i += 1) {
        const a = j * stride + i;
        idx.push(a, a + stride + 1, a + 1, a, a + stride, a + stride + 1);
      }
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** WebGPU+WebGL2 native sculpted 7-blade tapered curved grass tuft. */
export function getGrassClusterGeom(seed: number): Geometry {
  return cachedGeom(`grass7:${seed}`, () => {
    const rng = mulberry32(seed);
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let b = 0; b < 7; b += 1) {
      const ang = (b / 7) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const rad = 0.02 + rng() * 0.07;
      const h = 0.18 + rng() * 0.16;
      const lean = 0.06 + rng() * 0.1;
      const w0 = 0.022 + rng() * 0.01;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const baseV = pos.length / 3;
      for (let s = 0; s <= 3; s += 1) {
        const f = s / 3;
        const w = w0 * (1 - f * 0.92);
        const r = rad + lean * f * f;
        const y = h * f;
        const cx = ca * r;
        const cz = sa * r;
        pos.push(cx - sa * w, y, cz + ca * w, cx + sa * w, y, cz - ca * w);
        norm.push(ca * 0.35, 0.92, sa * 0.35, ca * 0.35, 0.92, sa * 0.35);
        uv.push(0, f, 1, f);
      }
      for (let s = 0; s < 3; s += 1) {
        const v0 = baseV + s * 2;
        idx.push(v0, v0 + 1, v0 + 3, v0, v0 + 3, v0 + 2, v0, v0 + 3, v0 + 1, v0, v0 + 2, v0 + 3);
      }
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** Curved Pixar/cycles studio L-cyclorama sweep. */
export function getCycloramaGeom(): Geometry {
  return cachedGeom("cyc:studio", () => {
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const wHalf = 11;
    const xSegs = 12;
    const profile: Array<[number, number, number, number]> = [];
    for (let i = 0; i <= 4; i += 1) profile.push([0, 4 - i * 1.4, 1, 0]);
    const r = 2.6;
    for (let i = 1; i <= 8; i += 1) {
      const a = (i / 8) * (Math.PI / 2);
      profile.push([r - Math.cos(a) * r, -1.6 - Math.sin(a) * r, Math.cos(a), Math.sin(a)]);
    }
    for (let i = 1; i <= 4; i += 1) profile.push([r + i * 1.5, -1.6 - r, 0, 1]);
    for (let p = 0; p < profile.length; p += 1) {
      const [py, pz, ny, nz] = profile[p]!;
      const v = p / (profile.length - 1);
      for (let xi = 0; xi <= xSegs; xi += 1) {
        const u = xi / xSegs;
        pos.push(-wHalf + u * wHalf * 2, py, pz);
        norm.push(0, ny, nz);
        uv.push(u, v);
      }
    }
    const stride = xSegs + 1;
    for (let p = 0; p < profile.length - 1; p += 1) {
      for (let xi = 0; xi < xSegs; xi += 1) {
        const a = p * stride + xi;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, b, d, a, d, c);
      }
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** Sweeping tapered wavy aurora curtain ribbon (pinches cleanly to 0 at both tips). */
export function getAuroraRibbonGeom(seed: number): Geometry {
  return cachedGeom(`aurora:${seed}`, () => {
    const segs = 36;
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i += 1) {
      const u = i / segs;
      const taper = Math.pow(Math.sin(u * Math.PI), 1.45);
      const x = (u - 0.5) * 18;
      const z = Math.sin(u * Math.PI * 2.4 + seed * 0.7) * 1.6;
      const yBase = Math.sin(u * Math.PI * 1.8 + seed) * 0.65 + (u - 0.5) * 0.85;
      const h = (0.12 + 0.62 * taper) * taper;
      pos.push(x, yBase, z, x, yBase + h, z - 0.3);
      norm.push(0, 0.2, 0.98, 0, 0.2, 0.98);
      uv.push(u, 0, u, 1);
    }
    for (let i = 0; i < segs; i += 1) {
      const a = i * 2;
      idx.push(a, a + 2, a + 3, a, a + 3, a + 1, a, a + 3, a + 2, a, a + 1, a + 3);
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** Double-sided annular ring disc (Saturnian rings & Kerr accretion disc). */
export function getRingDiscGeom(innerR: number, outerR: number, segments = 64): Geometry {
  return cachedGeom(`ring:${innerR.toFixed(2)}:${outerR.toFixed(2)}:${segments}`, () => {
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segments; i += 1) {
      const v = i / segments;
      const ang = v * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      pos.push(ca * innerR, 0, sa * innerR, ca * outerR, 0, sa * outerR);
      norm.push(0, 1, 0, 0, 1, 0);
      uv.push(0, v, 1, v);
    }
    for (let i = 0; i < segments; i += 1) {
      const a = i * 2;
      idx.push(a, a + 1, a + 3, a, a + 3, a + 2, a, a + 3, a + 1, a, a + 2, a + 3);
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** Eroded 3D heightfield relief terrain slab for history-diorama archetypes. */
export function getReliefSlabGeom(seed: number, archetype: DioramaArchetype, vExag = 1): Geometry {
  return cachedGeom(`relief:${seed}:${archetype}:${vExag.toFixed(2)}`, () => {
    const n = 22;
    const width = 4.6;
    const depth = 2.9;
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const heightAt = (u: number, v: number): number => {
      const base = fbm2(u * 4.5, v * 4.5, seed + 17, 4);
      const ridge = 1 - Math.abs(fbm2(u * 7.2 + 2.1, v * 7.2, seed + 53, 3) * 2 - 1);
      const edgeFade = Math.min(1, Math.min(u, 1 - u, v, 1 - v) * 8);
      let h = (base * 0.34 + ridge * ridge * 0.32) * edgeFade;
      if (archetype === "naval-coast") h *= smoothstepRange(0.28, 0.72, 1 - v);
      else if (archetype === "artifact-pedestal") {
        const d = Math.hypot(u - 0.5, v - 0.5);
        h = d < 0.22 ? 0.28 : h * 0.5;
      } else if (archetype === "architectural-relief") {
        h = Math.round(h * 5) / 5;
      } else if (archetype === "timeline-zoom") {
        h = h * 0.75 + Math.sin(u * Math.PI * 3) * 0.06 * edgeFade;
      }
      return Math.max(0.02, h * vExag);
    };
    const grid: number[][] = [];
    for (let j = 0; j <= n; j += 1) {
      const row: number[] = [];
      const v = j / n;
      for (let i = 0; i <= n; i += 1) row.push(heightAt(i / n, v));
      grid.push(row);
    }
    for (let j = 0; j <= n; j += 1) {
      const v = j / n;
      for (let i = 0; i <= n; i += 1) {
        const u = i / n;
        const h = grid[j]![i]!;
        const hl = grid[j]![Math.max(0, i - 1)]!;
        const hr = grid[j]![Math.min(n, i + 1)]!;
        const hd = grid[Math.max(0, j - 1)]![i]!;
        const hu = grid[Math.min(n, j + 1)]![i]!;
        pos.push((u - 0.5) * width, h, (v - 0.5) * depth);
        norm.push((hl - hr) * 4, 1, (hd - hu) * 4);
        uv.push(u, v);
      }
    }
    const stride = n + 1;
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const a = j * stride + i;
        idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** 3D tactical glowing spline ribbon connecting waypoints over terrain. */
export function getTacticalSplineGeom(key: string, points: readonly Vec3[], halfWidth = 0.045): Geometry {
  return cachedGeom(`spline:${key}`, () => {
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i]!;
      const prev = points[Math.max(0, i - 1)]!;
      const next = points[Math.min(points.length - 1, i + 1)]!;
      const dx = next[0] - prev[0];
      const dz = next[2] - prev[2];
      const len = Math.hypot(dx, dz) || 1;
      const sx = (-dz / len) * halfWidth;
      const sz = (dx / len) * halfWidth;
      const u = i / Math.max(1, points.length - 1);
      pos.push(p[0] - sx, p[1], p[2] - sz, p[0] + sx, p[1], p[2] + sz);
      norm.push(0, 1, 0, 0, 1, 0);
      uv.push(u, 0, u, 1);
    }
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = i * 2;
      idx.push(a, a + 2, a + 3, a, a + 3, a + 1, a, a + 3, a + 2, a, a + 1, a + 3);
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

/** Sleek curved broadcast anchor desk arc mesh. */
export function getCurvedDeskGeom(): Geometry {
  return cachedGeom("desk:broadcast", () => {
    const segs = 20;
    const innerR = 1.65;
    const outerR = 2.45;
    const yTop = 0.94;
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i += 1) {
      const u = i / segs;
      const ang = -0.78 + u * 1.56;
      const sa = Math.sin(ang);
      const ca = Math.cos(ang);
      const xIn = sa * innerR;
      const zIn = ca * innerR - 1.9;
      const xOut = sa * outerR;
      const zOut = ca * outerR - 1.9;
      pos.push(xOut, 0, zOut, xOut, yTop, zOut, xIn, yTop, zIn, xIn, 0, zIn);
      norm.push(sa, 0.1, ca, sa * 0.4, 0.9, ca * 0.4, 0, 1, 0, -sa, 0.1, -ca);
      uv.push(u, 0, u, 0.5, u, 1, u, 0);
    }
    for (let i = 0; i < segs; i += 1) {
      const a = i * 4;
      const b = a + 4;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
      idx.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
      idx.push(a + 2, b + 2, b + 3, a + 2, b + 3, a + 3);
    }
    return buildMeshP3N3T4T2(pos, norm, uv, idx);
  });
}

export function xform(pos: Vec3, rot: Vec3 = [0, 0, 0], scale: Vec3 = [1, 1, 1]): Mat4 {
  return composeMat4([pos[0], pos[1], pos[2]], quatFromEuler(rot[0], rot[1], rot[2]), [scale[0], scale[1], scale[2]]);
}

export interface Set641MaterialOpts {
  readonly name: string;
  readonly baseColor: Vec4;
  readonly family?: SetMaterialFamily;
  readonly style?: "toon" | "pbr";
  readonly textureKind?: ProceduralTextureKind;
  readonly seed?: number;
  readonly metallic?: number;
  readonly roughness?: number;
  readonly emissiveColor?: Vec3;
  readonly emissiveStrength?: number;
}

/** LR-WP-3 matched control takes: families swapped for every material built while the remap is set. */
let activeFamilyRemap: Partial<Record<SetMaterialFamily, SetMaterialFamily>> = {};

/** Set (or clear with `undefined`) the material-family remap the 6.4.1 set builder applies. */
export function setSet641MaterialFamilyRemap(remap: Partial<Record<SetMaterialFamily, SetMaterialFamily>> | undefined): void {
  activeFamilyRemap = remap ?? {};
}

export function makeSet641Material(opts: Set641MaterialOpts): RenderMaterial {
  const requested = opts.family ?? "standard";
  const family = activeFamilyRemap[requested] ?? requested;
  const hasEmissive = Boolean(opts.emissiveStrength && opts.emissiveStrength > 0.001);
  if (opts.style === "toon" && !opts.textureKind && !hasEmissive) {
    return new AnimationToonMaterial({
      name: opts.name,
      baseColor: [opts.baseColor[0], opts.baseColor[1], opts.baseColor[2], opts.baseColor[3]],
      bands: 4,
      shadowFloor: 0.34,
      lightDirection: [0.4, 0.82, 0.45],
      rimColor: [0.76, 0.86, 1],
      rimPower: 3,
      rimIntensity: 0.38
    });
  }
  const familyTuning: Record<
    SetMaterialFamily,
    { metallic: number; roughness: number; clearcoat?: number; sheen?: Vec3; bump?: number }
  > = {
    standard: { metallic: 0.04, roughness: 0.72 },
    velvet: { metallic: 0, roughness: 0.94, sheen: [0.72, 0.76, 0.85] },
    subsurface: { metallic: 0, roughness: 0.42, sheen: [0.95, 0.88, 0.78] },
    carPaint: { metallic: 0.55, roughness: 0.2, clearcoat: 0.92 },
    galvanizedZinc: { metallic: 0.68, roughness: 0.36 },
    wetPavement: { metallic: 0.06, roughness: 0.3, clearcoat: 0.52 },
    brushedMetal: { metallic: 0.74, roughness: 0.3 },
    ceramic: { metallic: 0.02, roughness: 0.28, clearcoat: 0.58 },
    wood: { metallic: 0.02, roughness: 0.58 },
    meadowClover: { metallic: 0, roughness: 0.92 }
  };
  const tune = familyTuning[family];
  const metallic = opts.metallic ?? tune.metallic;
  const roughness = opts.roughness ?? tune.roughness;
  const emissiveColor = opts.emissiveColor ?? [0, 0, 0];
  const emissiveStrength = opts.emissiveStrength ?? 0;

  if (opts.textureKind) {
    const tex = getProceduralTexture(opts.textureKind, opts.seed ?? 1001);
    const bump = tune.bump ? getProceduralTexture("bump-micro", opts.seed ?? 1001) : undefined;
    return new TexturedPBRMaterial({
      name: opts.name,
      baseColor: [opts.baseColor[0], opts.baseColor[1], opts.baseColor[2], opts.baseColor[3]],
      baseColorTexture: tex.texture,
      baseColorSampler: tex.sampler,
      ...(bump ? { bumpTexture: bump.texture, bumpSampler: bump.sampler, bumpFactor: tune.bump } : {}),
      metallic,
      roughness,
      emissiveColor: [emissiveColor[0], emissiveColor[1], emissiveColor[2]],
      emissiveStrength,
      ...(tune.clearcoat ? { clearcoatFactor: tune.clearcoat, clearcoatRoughnessFactor: 0.14 } : {}),
      ...(tune.sheen ? { sheenColorFactor: tune.sheen, sheenRoughnessFactor: 0.65 } : {})
    });
  }

  const bump = tune.bump ? getProceduralTexture("bump-micro", opts.seed ?? 1001) : undefined;
  return new PBRMaterial({
    name: opts.name,
    baseColor: [opts.baseColor[0], opts.baseColor[1], opts.baseColor[2], opts.baseColor[3]],
    metallic,
    roughness,
    emissiveColor: [emissiveColor[0], emissiveColor[1], emissiveColor[2]],
    emissiveStrength,
    ...(bump ? { bumpTexture: bump.binding, bumpFactor: tune.bump } : {}),
    ...(tune.clearcoat ? { clearcoatFactor: tune.clearcoat, clearcoatRoughnessFactor: 0.15 } : {}),
    ...(tune.sheen ? { sheenColorFactor: tune.sheen, sheenRoughnessFactor: 0.65 } : {})
  });
}
