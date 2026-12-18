/**
 * Aura3D 6.4.2 — Scene-Compiler Bridge Handlers for 6.4.0 Declarative World,
 * Urban, Weather, and PCG Builders.
 *
 * Compiles all 11 declarative 6.4.0 node kinds (+ `"pcg"` alias for
 * `"pcg-biome-graph"`) into real, animated, high-craft GPU geometry and
 * instanced batches on BOTH WebGPU (WGSL) and WebGL2 (GLSL ES 3.00) using
 * `@aura3d/rendering`'s native `PBRMaterial` / `InstancedPBRMaterial` and
 * `VertexFormat` contracts (zero WebGPU shader validation warnings, zero
 * impact on the minimal `one-cube` WebGL2 direct-path kernel).
 */

import {
  Geometry,
  IndexBuffer,
  InstancedPBRMaterial,
  PBRMaterial,
  VertexBuffer,
  VertexFormat,
  computeBounds,
  type CollectedLight,
  type RenderItem,
  type RenderMaterial
} from "@aura3d/rendering";
import {
  AeolianSurfaceSystem,
  BotanicalUnderstoryField,
  FlowerMeadowField,
  GpuCrowdController,
  KuramotoFirefliesField,
  LEAF_PRESETS,
  PcgBiomeGraph,
  SnowAccumulationSystem,
  SpatialHashBoidsSystem,
  SwirlingLeavesField,
  buildLightningRibbonMesh,
  createBoidMeshGeometry,
  createNeonSignSpec,
  createSpectatorProxyMesh,
  generateLightningBolt,
  type BoidsBounds,
  type LeafPreset,
  type LightningBoltGeometry,
  type NeonSignSpec,
  type PcgBounds2D,
  type PcgNodeDefinition,
  type PcgScatteredPoint
} from "@aura3d/rendering/world";
import { PointLight } from "@aura3d/scene";
import { nodeHandlerFor, registerNodeHandler, type NodeHandler } from "../../contracts/compiler.js";
import type { AuraColor, AuraRuntimeNodeHandle, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import type {
  AuraWorldCrowdNode,
  AuraWorldFirefliesNode,
  AuraWorldFlockNode,
  AuraWorldLeavesNode,
  AuraWorldUnderstoryNode
} from "../world/livingWorlds.js";
import type { AuraNeonSignNode } from "../world/urbanSystems.js";
import type {
  AuraAeolianSurfaceNode,
  AuraFlowerMeadowNode,
  AuraLightningNode,
  AuraSnowCoverNode
} from "../world/weatherSystems.js";
import type { AuraPcgNode, AuraPcgOptions } from "../world/pcgWorld.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeQueryState } from "../app/runtimeNodes.js";
import { colorToLinearRgba } from "../colorUtils.js";
import { drawStateOf } from "../sceneMath.js";
import { localMatrixOf } from "../sceneGraph.js";
import { worldTransformOf } from "./sceneGraph.js";
import { setMaterialInstanceColorTarget } from "../../production-runtime/ModelMaterialOverrides.js";

const V64_OWNER = "prd10" as const;

export const V64_WORLD_NODE_KINDS = [
  "living-flock",
  "living-fireflies",
  "living-leaves",
  "living-understory",
  "living-crowd",
  "flowerMeadow",
  "neon-sign",
  "branchingLightning",
  "snowCover",
  "aeolianSurface",
  "pcg-biome-graph",
  "pcg"
] as const;

export type V64WorldNodeKind = (typeof V64_WORLD_NODE_KINDS)[number];

/* -------------------------------------------------------------------------- */
/* Shared Pure Math, Geometry, Color & Transform Helpers                      */
/* -------------------------------------------------------------------------- */

const P3N3C4 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "normal", components: 3, offset: 12 },
  { semantic: "color", components: 4, offset: 24 }
]);

type Rgb3 = readonly [number, number, number];

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clampCount(raw: number | undefined, fallback: number, max: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return Math.min(fallback, max);
  return Math.max(1, Math.min(max, Math.floor(raw)));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resolveLinearRgb3(
  input: AuraColor | readonly [number, number, number] | undefined,
  fallback: Rgb3
): Rgb3 {
  if (input === undefined) return fallback;
  if (Array.isArray(input) && input.length >= 3) {
    const r = Number(input[0]), g = Number(input[1]), b = Number(input[2]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [clamp01(r), clamp01(g), clamp01(b)];
    }
    return fallback;
  }
  if (typeof input === "string" && input.trim().length > 0) {
    try {
      const [r, g, b] = colorToLinearRgba(input);
      return [clamp01(r), clamp01(g), clamp01(b)];
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function nodeLabel(node: { readonly id?: string; readonly name?: string; readonly kind: string }): string {
  return `v64.${node.kind}.${node.id ?? node.name ?? "node"}`;
}

function isVisible(
  node: { readonly visible?: boolean },
  handle: AuraRuntimeNodeHandle | undefined
): boolean {
  if (handle && "snapshot" in handle) return runtimeNodeEffectiveVisibility(handle);
  return node.visible !== false;
}

function resolveNodeWorldMatrix(
  node: AuraTransformSpec & { readonly options?: { readonly position?: AuraVec3; readonly rotation?: AuraVec3; readonly scale?: number | AuraVec3 } },
  handle: AuraRuntimeNodeHandle | undefined
): Float32Array {
  if (handle && "snapshot" in handle) {
    const world = runtimeNodeQueryState(handle)?.worldMatrix;
    if (world) return world;
  }
  const flattened = !handle ? worldTransformOf(node)?.matrix : undefined;
  if (flattened) return Float32Array.from(flattened);
  return localMatrixOf(
    {
      ...node,
      position: handle?.position ?? node.position ?? node.options?.position,
      rotation: handle?.rotation ?? node.rotation ?? node.options?.rotation,
      scale: handle?.scale ?? node.scale ?? node.options?.scale
    },
    new Float32Array(16)
  );
}

function transformPointMat4(m: Float32Array, x: number, y: number, z: number): readonly [number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
  ];
}

interface TimeTracker {
  lastSeconds: number | null;
  elapsed: number;
}

/** Converts compiler `time` (milliseconds from renderer loop) into smooth clamped delta seconds. */
function stepTimeTracker(tracker: TimeTracker, timeMs: number): { readonly dt: number; readonly seconds: number } {
  const rawSeconds = Number.isFinite(timeMs) ? Math.max(0, timeMs / 1000) : tracker.elapsed;
  if (tracker.lastSeconds === null) {
    tracker.lastSeconds = rawSeconds;
    tracker.elapsed = rawSeconds;
    return { dt: 0, seconds: rawSeconds };
  }
  const delta = rawSeconds - tracker.lastSeconds;
  tracker.lastSeconds = rawSeconds;
  const dt = delta > 0 ? Math.min(0.05, delta) : 0;
  tracker.elapsed += dt;
  return { dt, seconds: tracker.elapsed };
}

/** Write column-major T * Rz * Ry * Rx * S matrix into `out[o..o+15]` with zero allocations. */
function writeMatrixTRS(
  out: Float32Array,
  o: number,
  tx: number, ty: number, tz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number
): void {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;

  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;

  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;

  out[o] = r00 * sx;      out[o + 1] = r10 * sx;  out[o + 2] = r20 * sx;  out[o + 3] = 0;
  out[o + 4] = r01 * sy;  out[o + 5] = r11 * sy;  out[o + 6] = r21 * sy;  out[o + 7] = 0;
  out[o + 8] = r02 * sz;  out[o + 9] = r12 * sz;  out[o + 10] = r22 * sz; out[o + 11] = 0;
  out[o + 12] = tx;       out[o + 13] = ty;       out[o + 14] = tz;       out[o + 15] = 1;
}

/** Write column-major T * R(forward +Z, bank roll) * S matrix into `out[o..o+15]`. */
function writeMatrixForward(
  out: Float32Array,
  o: number,
  tx: number, ty: number, tz: number,
  vx: number, vy: number, vz: number,
  bankRad: number,
  sx: number, sy: number, sz: number
): void {
  const len = Math.hypot(vx, vy, vz);
  let fx = 0, fy = 0, fz = 1;
  if (len > 1e-5) {
    fx = vx / len;
    fy = vy / len;
    fz = vz / len;
  }
  // Right = normalize(worldUp x forward) so local +Z points along velocity and +Y points up.
  let rx = fz;
  let ry = 0;
  let rz = -fx;
  let rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-4) {
    rx = 1; ry = 0; rz = 0;
    rLen = 1;
  } else {
    rx /= rLen; rz /= rLen;
  }
  // Up = forward x right
  let ux = fy * rz - fz * ry;
  let uy = fz * rx - fx * rz;
  let uz = fx * ry - fy * rx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;

  if (Math.abs(bankRad) > 1e-5) {
    const cb = Math.cos(bankRad), sb = Math.sin(bankRad);
    const nrx = rx * cb + ux * sb;
    const nry = ry * cb + uy * sb;
    const nrz = rz * cb + uz * sb;
    const nux = ux * cb - rx * sb;
    const nuy = uy * cb - ry * sb;
    const nuz = uz * cb - rz * sb;
    rx = nrx; ry = nry; rz = nrz;
    ux = nux; uy = nuy; uz = nuz;
  }

  out[o] = rx * sx;       out[o + 1] = ry * sx;   out[o + 2] = rz * sx;   out[o + 3] = 0;
  out[o + 4] = ux * sy;   out[o + 5] = uy * sy;   out[o + 6] = uz * sy;   out[o + 7] = 0;
  out[o + 8] = fx * sz;   out[o + 9] = fy * sz;   out[o + 10] = fz * sz;  out[o + 11] = 0;
  out[o + 12] = tx;       out[o + 13] = ty;       out[o + 14] = tz;       out[o + 15] = 1;
}

/** Convert row-major 3×4 PCG matrix `[m00,m01,m02,tx, m10,m11,m12,ty, m20,m21,m22,tz]` to column-major 4×4. */
function writeRowMajor3x4AsColMajor4x4(
  out: Float32Array,
  dstOff: number,
  src: Float32Array,
  srcOff: number,
  extraScale = 1
): void {
  out[dstOff] = src[srcOff]! * extraScale;
  out[dstOff + 1] = src[srcOff + 4]! * extraScale;
  out[dstOff + 2] = src[srcOff + 8]! * extraScale;
  out[dstOff + 3] = 0;

  out[dstOff + 4] = src[srcOff + 1]! * extraScale;
  out[dstOff + 5] = src[srcOff + 5]! * extraScale;
  out[dstOff + 6] = src[srcOff + 9]! * extraScale;
  out[dstOff + 7] = 0;

  out[dstOff + 8] = src[srcOff + 2]! * extraScale;
  out[dstOff + 9] = src[srcOff + 6]! * extraScale;
  out[dstOff + 10] = src[srcOff + 10]! * extraScale;
  out[dstOff + 11] = 0;

  out[dstOff + 12] = src[srcOff + 3]!;
  out[dstOff + 13] = src[srcOff + 7]!;
  out[dstOff + 14] = src[srcOff + 11]!;
  out[dstOff + 15] = 1;
}

function buildIndexedPbrGeometry(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  indices: ArrayLike<number>,
  colors?: ArrayLike<number>
): Geometry {
  const vertexCount = Math.floor(positions.length / 3);
  const hasColors = colors !== undefined && colors.length >= vertexCount * 4;
  const vb = new VertexBuffer(hasColors ? P3N3C4 : VertexFormat.P3N3, vertexCount);
  for (let i = 0; i < vertexCount; i += 1) {
    const p = i * 3;
    const px = Number.isFinite(positions[p]) ? positions[p]! : 0;
    const py = Number.isFinite(positions[p + 1]) ? positions[p + 1]! : 0;
    const pz = Number.isFinite(positions[p + 2]) ? positions[p + 2]! : 0;
    let nx = Number.isFinite(normals[p]) ? normals[p]! : 0;
    let ny = Number.isFinite(normals[p + 1]) ? normals[p + 1]! : 1;
    let nz = Number.isFinite(normals[p + 2]) ? normals[p + 2]! : 0;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-6) {
      nx /= nLen; ny /= nLen; nz /= nLen;
    } else {
      nx = 0; ny = 1; nz = 0;
    }
    vb.setAttribute(i, "position", [px, py, pz]);
    vb.setAttribute(i, "normal", [nx, ny, nz]);
    if (hasColors) {
      const c = i * 4;
      vb.setAttribute(i, "color", [
        clamp01(colors[c] ?? 1),
        clamp01(colors[c + 1] ?? 1),
        clamp01(colors[c + 2] ?? 1),
        clamp01(colors[c + 3] ?? 1)
      ]);
    }
  }
  const indexArray: number[] = new Array(indices.length);
  for (let i = 0; i < indices.length; i += 1) indexArray[i] = indices[i]!;
  const ib = new IndexBuffer(indexArray, vertexCount);
  const bounds = computeBounds(vb);
  return new Geometry(vb, ib, "triangles", bounds);
}

/* -------------------------------------------------------------------------- */
/* Procedural Sculpted Low-Poly Botanical, Crystal & Prop Meshes              */
/* -------------------------------------------------------------------------- */

function createUvSphereGeometry(radius: number, segU: number, segV: number): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  for (let v = 0; v <= segV; v += 1) {
    const theta = (v / segV) * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let u = 0; u <= segU; u += 1) {
      const phi = (u / segU) * Math.PI * 2;
      const nx = Math.cos(phi) * sinT;
      const ny = cosT;
      const nz = Math.sin(phi) * sinT;
      pos.push(nx * radius, ny * radius, nz * radius);
      norm.push(nx, ny, nz);
    }
  }
  const stride = segU + 1;
  for (let v = 0; v < segV; v += 1) {
    for (let u = 0; u < segU; u += 1) {
      const a = v * stride + u;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Sculpted curved V-cambered leaf / sakura petal card (6 verts, 4 tris). */
function createCurvedLeafGeometry(): Geometry {
  const positions = new Float32Array([
     0.0,   0.0,  -0.55, // 0: stem base
     0.0,   0.07, -0.05, // 1: midrib ridge
     0.0,  -0.02,  0.58, // 2: leaf tip (gently recurved)
    -0.36,  0.02, -0.08, // 3: left lobe
     0.36,  0.02, -0.08, // 4: right lobe
     0.0,   0.04,  0.24  // 5: upper midrib
  ]);
  const normals = new Float32Array([
     0.0,  0.96, -0.26,
     0.0,  1.0,   0.0,
     0.0,  0.92,  0.38,
    -0.28, 0.96,  0.0,
     0.28, 0.96,  0.0,
     0.0,  0.99,  0.14
  ]);
  const indices = new Uint16Array([
    0, 3, 1,  0, 1, 4,
    1, 3, 5,  1, 5, 4,
    5, 3, 2,  5, 2, 4
  ]);
  return buildIndexedPbrGeometry(positions, normals, indices);
}

/** Sculpted 6-frond arched woodland fern rosette grounded at y = 0. */
function createFernRosetteGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const fronds = 6;
  for (let f = 0; f < fronds; f += 1) {
    const angle = (f / fronds) * Math.PI * 2 + (f % 2) * 0.22;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const tx = -sa, tz = ca;
    const len = 0.58 + (f % 3) * 0.09;
    const archH = 0.34 + (f % 2) * 0.08;
    const base = pos.length / 3;

    // 4 spine stations with left/right leaflet pairs forming a tapering arched frond.
    const stations: readonly (readonly [number, number, number])[] = [
      [0.02, 0.01, 0.04],
      [len * 0.38, archH * 0.78, 0.14],
      [len * 0.74, archH * 0.92, 0.11],
      [len, archH * 0.42, 0.01]
    ];
    for (let s = 0; s < stations.length; s += 1) {
      const [r, y, halfW] = stations[s]!;
      const cx = ca * r, cz = sa * r;
      pos.push(cx - tx * halfW, y, cz - tz * halfW);
      norm.push(ca * 0.25 - tx * 0.2, 0.92, sa * 0.25 - tz * 0.2);
      pos.push(cx + tx * halfW, y, cz + tz * halfW);
      norm.push(ca * 0.25 + tx * 0.2, 0.92, sa * 0.25 + tz * 0.2);
    }
    for (let s = 0; s < stations.length - 1; s += 1) {
      const v0 = base + s * 2;
      idx.push(v0, v0 + 2, v0 + 1, v0 + 1, v0 + 2, v0 + 3);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Organic 3-lobe faceted shrub / woodland bush seated at y = 0. */
function createShrubClusterGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const lobes: readonly (readonly [number, number, number, number, number])[] = [
    [0, 0.36, 0, 0.50, 0.38],
    [-0.28, 0.26, 0.18, 0.34, 0.28],
    [0.26, 0.28, -0.16, 0.36, 0.30]
  ];
  const segU = 7, segV = 5;
  for (let l = 0; l < lobes.length; l += 1) {
    const [ox, oy, oz, rx, ry] = lobes[l]!;
    const base = pos.length / 3;
    for (let v = 0; v <= segV; v += 1) {
      const theta = (v / segV) * Math.PI;
      const sinT = Math.sin(theta), cosT = Math.cos(theta);
      for (let u = 0; u <= segU; u += 1) {
        const phi = (u / segU) * Math.PI * 2;
        const wobble = 1 + 0.14 * Math.sin(phi * 3 + l * 1.9) * Math.cos(theta * 2 + l);
        const nx = Math.cos(phi) * sinT;
        const ny = cosT;
        const nz = Math.sin(phi) * sinT;
        pos.push(ox + nx * rx * wobble, Math.max(0, oy + ny * ry * wobble), oz + nz * rx * wobble);
        norm.push(nx, ny, nz);
      }
    }
    const stride = segU + 1;
    for (let v = 0; v < segV; v += 1) {
      for (let u = 0; u < segU; u += 1) {
        const a = base + v * stride + u;
        idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Hanging leafy ivy tendril strip hanging down from y = 0 to y = -1. */
function createIvyTendrilGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const pairs = 5;
  for (let i = 0; i < pairs; i += 1) {
    const y0 = -(i / pairs);
    const y1 = -((i + 1) / pairs);
    const sway = Math.sin(i * 1.3) * 0.04;
    const base = pos.length / 3;
    const w = 0.065 * (1 - i * 0.08);
    pos.push(sway - w, y0, 0, sway + w, y0, 0, sway - w * 0.85, y1, 0.03, sway + w * 0.85, y1, -0.03);
    norm.push(0, 0.15, 0.98, 0, 0.15, 0.98, 0, 0.15, 0.98, 0, 0.15, 0.98);
    idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Sculpted 5-petal wildflower blossom cup on a slender stem, grounded at y = 0..1. */
function createWildflowerBlossomGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  // Slender crossed stem planes (0..0.84)
  const addQuad = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    p3: readonly [number, number, number],
    n: readonly [number, number, number]
  ): void => {
    const b = pos.length / 3;
    pos.push(...p0, ...p1, ...p2, ...p3);
    norm.push(...n, ...n, ...n, ...n);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  addQuad([-0.022, 0, 0], [0.022, 0, 0], [0.016, 0.86, 0], [-0.016, 0.86, 0], [0, 0.2, 0.98]);
  addQuad([0, 0, -0.022], [0, 0, 0.022], [0, 0.86, 0.016], [0, 0.86, -0.016], [0.98, 0.2, 0]);

  // 5 radiating cupped petals at y = 0.86..1.0
  const petals = 5;
  const petalLen = 0.24;
  const petalHalfW = 0.085;
  for (let p = 0; p < petals; p += 1) {
    const a = (p / petals) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tx = -sa, tz = ca;
    const base = pos.length / 3;
    pos.push(
      0, 0.85, 0,
      ca * petalLen * 0.52 - tx * petalHalfW, 0.93, sa * petalLen * 0.52 - tz * petalHalfW,
      ca * petalLen, 0.99, sa * petalLen,
      ca * petalLen * 0.52 + tx * petalHalfW, 0.93, sa * petalLen * 0.52 + tz * petalHalfW
    );
    const nx = ca * 0.35, ny = 0.93, nz = sa * 0.35;
    norm.push(0, 1, 0, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** 4-blade radiating grass tuft grounded at y = 0..0.55. */
function createGrassTuftGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const blades = 4;
  for (let i = 0; i < blades; i += 1) {
    const a = (i / blades) * Math.PI * 2 + 0.3;
    const ca = Math.cos(a), sa = Math.sin(a);
    const tx = -sa, tz = ca;
    const h = 0.42 + (i % 2) * 0.14;
    const lean = 0.16 + (i % 3) * 0.05;
    const base = pos.length / 3;
    pos.push(
      -tx * 0.055, 0, -tz * 0.055,
       tx * 0.055, 0,  tz * 0.055,
      ca * lean * 0.45 - tx * 0.032, h * 0.58, sa * lean * 0.45 - tz * 0.032,
      ca * lean * 0.45 + tx * 0.032, h * 0.58, sa * lean * 0.45 + tz * 0.032,
      ca * lean, h, sa * lean
    );
    norm.push(ca * 0.3, 0.95, sa * 0.3, ca * 0.3, 0.95, sa * 0.3, ca * 0.4, 0.9, sa * 0.4, ca * 0.4, 0.9, sa * 0.4, ca * 0.5, 0.85, sa * 0.5);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Tiny diamond crystal facet for sparkling snow / sunlit quartz glints. */
function createCrystalGlintGeometry(radius: number): Geometry {
  const r = radius;
  const h = radius * 0.8;
  const positions = new Float32Array([
    0, h, 0,
    r, 0, 0,
    0, 0, r,
    -r, 0, 0,
    0, 0, -r,
    0, -h * 0.4, 0
  ]);
  const normals = new Float32Array([
    0, 1, 0,
    1, 0.3, 0,
    0, 0.3, 1,
    -1, 0.3, 0,
    0, 0.3, -1,
    0, -1, 0
  ]);
  const indices = new Uint16Array([
    0, 2, 1,  0, 3, 2,  0, 4, 3,  0, 1, 4,
    5, 1, 2,  5, 2, 3,  5, 3, 4,  5, 4, 1
  ]);
  return buildIndexedPbrGeometry(positions, normals, indices);
}

/** Faceted mossy granite boulder seated cleanly at y = 0. */
function createBoulderGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const segU = 8, segV = 5;
  for (let v = 0; v <= segV; v += 1) {
    const theta = (v / segV) * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let u = 0; u <= segU; u += 1) {
      const phi = (u / segU) * Math.PI * 2;
      const facet = 0.82 + 0.22 * Math.sin(phi * 2.0 + 0.6) * Math.sin(theta * 2.0) + 0.1 * Math.cos(phi * 3.0);
      const nx = Math.cos(phi) * sinT;
      const ny = cosT;
      const nz = Math.sin(phi) * sinT;
      const y = Math.max(-0.08, (ny * 0.68 + 0.48) * facet);
      pos.push(nx * 0.92 * facet, y, nz * 0.85 * facet);
      norm.push(nx, ny, nz);
    }
  }
  const stride = segU + 1;
  for (let v = 0; v < segV; v += 1) {
    for (let u = 0; u < segU; u += 1) {
      const a = v * stride + u;
      idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Stylized layered conifer/biome tree with grounded trunk + 3 tiered canopy cones (y = 0..3.6). */
function createBiomeTreeGeometry(): Geometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const sides = 7;

  // Trunk cylinder (y = 0..1.1)
  const trunkBase = pos.length / 3;
  for (let i = 0; i <= sides; i += 1) {
    const a = (i / sides) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    pos.push(ca * 0.16, 0, sa * 0.16, ca * 0.11, 1.15, sa * 0.11);
    norm.push(ca, 0.08, sa, ca, 0.08, sa);
  }
  for (let i = 0; i < sides; i += 1) {
    const v0 = trunkBase + i * 2;
    idx.push(v0, v0 + 1, v0 + 2, v0 + 2, v0 + 1, v0 + 3);
  }

  // 3 stacked canopy tiers
  const tiers: readonly (readonly [number, number, number])[] = [
    [0.95, 2.25, 1.15],
    [1.65, 2.95, 0.90],
    [2.35, 3.65, 0.62]
  ];
  for (const [yBot, yTop, rad] of tiers) {
    const tipIndex = pos.length / 3;
    pos.push(0, yTop, 0);
    norm.push(0, 1, 0);
    const ringStart = pos.length / 3;
    for (let i = 0; i <= sides; i += 1) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(ca * rad, yBot, sa * rad);
      norm.push(ca * 0.78, 0.62, sa * 0.78);
    }
    for (let i = 0; i < sides; i += 1) {
      idx.push(tipIndex, ringStart + i + 1, ringStart + i);
    }
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Unit box grounded at y = 0..1 for fence posts/rails/structures. */
function createUnitPostGeometry(w: number, h: number, d: number, centeredY = false): Geometry {
  const hw = w * 0.5, hd = d * 0.5;
  const y0 = centeredY ? -h * 0.5 : 0;
  const y1 = centeredY ? h * 0.5 : h;
  const faces: readonly (readonly [readonly [number, number, number], readonly (readonly [number, number, number])[]])[] = [
    [[0, 0, 1], [[-hw, y0, hd], [hw, y0, hd], [hw, y1, hd], [-hw, y1, hd]]],
    [[0, 0, -1], [[hw, y0, -hd], [-hw, y0, -hd], [-hw, y1, -hd], [hw, y1, -hd]]],
    [[1, 0, 0], [[hw, y0, hd], [hw, y0, -hd], [hw, y1, -hd], [hw, y1, hd]]],
    [[-1, 0, 0], [[-hw, y0, -hd], [-hw, y0, hd], [-hw, y1, hd], [-hw, y1, -hd]]],
    [[0, 1, 0], [[-hw, y1, hd], [hw, y1, hd], [hw, y1, -hd], [-hw, y1, -hd]]],
    [[0, -1, 0], [[-hw, y0, -hd], [hw, y0, -hd], [hw, y0, hd], [-hw, y0, hd]]]
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  for (const [n, verts] of faces) {
    const b = pos.length / 3;
    for (const v of verts) {
      pos.push(v[0], v[1], v[2]);
      norm.push(n[0], n[1], n[2]);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/** Flat annular/solid disc grounded in XZ plane for scorch decals or ground rings. */
function createDiscGeometry(radius: number, segments = 24): Geometry {
  const pos: number[] = [0, 0, 0];
  const norm: number[] = [0, 1, 0];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    pos.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
    norm.push(0, 1, 0);
  }
  for (let i = 1; i <= segments; i += 1) {
    idx.push(0, i + 1, i);
  }
  return buildIndexedPbrGeometry(pos, norm, idx);
}

/* -------------------------------------------------------------------------- */
/* 1. living-flock (`world.flock`)                                            */
/* -------------------------------------------------------------------------- */

interface FlockRecord {
  readonly system: SpatialHashBoidsSystem;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const flockRecords = new WeakMap<object, FlockRecord>();

const FLOCK_PALETTES: Readonly<Record<"birds" | "fish-school" | "butterflies", readonly Rgb3[]>> = {
  birds: [
    [0.16, 0.20, 0.27],
    [0.86, 0.84, 0.78],
    [0.44, 0.34, 0.24],
    [0.24, 0.31, 0.42]
  ],
  "fish-school": [
    [0.20, 0.62, 0.78],
    [0.48, 0.82, 0.86],
    [0.16, 0.45, 0.72],
    [0.72, 0.88, 0.92]
  ],
  butterflies: [
    [0.95, 0.48, 0.08],
    [0.18, 0.52, 0.96],
    [0.96, 0.80, 0.16],
    [0.84, 0.36, 0.88]
  ]
};

function updateFlockTransforms(record: FlockRecord, elapsed: number): void {
  const { system, instanceTransforms } = record;
  const count = system.count;
  const pos = system.positions;
  const vel = system.velocities;
  const scales = system.scales;
  const phases = system.wingPhases;
  const flapSpeed = system.wingFlapSpeed;
  const baseScale = system.preset === "birds" ? 0.68 : system.preset === "fish-school" ? 0.55 : 0.48;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const vx = vel[p]!, vy = vel[p + 1]!, vz = vel[p + 2]!;
    const s = (scales[i] ?? 1) * baseScale;
    const phase = (phases[i] ?? 0) + elapsed * flapSpeed;
    const flap = Math.sin(phase);
    // Bank smoothly into turns and subtly articulate wing-beat thickness/glide.
    const bank = Math.max(-0.55, Math.min(0.55, (vx * 0.09 - vz * 0.05) + flap * 0.12));
    const sy = s * (0.78 + 0.42 * flap);
    const sx = s * (1.0 - 0.12 * Math.abs(flap));
    writeMatrixForward(
      instanceTransforms,
      i * 16,
      pos[p]!,
      pos[p + 1]! + flap * 0.04 * s,
      pos[p + 2]!,
      vx,
      vy,
      vz,
      bank,
      sx,
      sy,
      s
    );
  }
}

export const livingFlockHandler: NodeHandler<{ readonly kind: "living-flock" }> = {
  kind: "living-flock",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldFlockNode;
    const opts = node.options ?? {};
    const count = clampCount(opts.count, 64, 256);
    const boundsInput = opts.bounds;
    const resolvedBounds: readonly [number, number, number] | BoidsBounds | undefined =
      boundsInput === undefined
        ? undefined
        : Array.isArray(boundsInput)
          ? [boundsInput[0], boundsInput[1], boundsInput[2]]
          : (boundsInput as BoidsBounds);

    const system = new SpatialHashBoidsSystem({
      ...opts,
      count,
      ...(resolvedBounds ? { bounds: resolvedBounds } : {})
    });
    // Warm up a few frames so flock formation is naturally spaced on frame 0.
    for (let s = 0; s < 4; s += 1) system.step(1 / 60);

    const mesh = createBoidMeshGeometry(system.preset);
    // Add crisp dihedral V-wing lift on birds so silhouettes pop against bright skies.
    const positions = Float32Array.from(mesh.positions);
    if (system.preset === "birds") {
      positions[4 * 3 + 1] = 0.24;
      positions[6 * 3 + 1] = 0.24;
      positions[5 * 3 + 1] = 0.14;
      positions[7 * 3 + 1] = 0.14;
    }
    const geometry = buildIndexedPbrGeometry(positions, mesh.normals, mesh.indices);
    const label = nodeLabel(node);
    const isMetallicFish = system.preset === "fish-school";
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: isMetallicFish ? 0.55 : 0.05,
      roughness: isMetallicFish ? 0.26 : 0.58,
      renderState: { cullMode: "none" }
    });

    const palette = FLOCK_PALETTES[system.preset];
    const instanceColors = new Float32Array(count * 4);
    const rng = mulberry32(system.seed ^ 0x464c4f43);
    for (let i = 0; i < count; i += 1) {
      const c = palette[(system.speciesIds[i] ?? i) % palette.length]!;
      const jitter = 0.88 + rng() * 0.22;
      const o = i * 4;
      instanceColors[o] = clamp01(c[0] * jitter);
      instanceColors[o + 1] = clamp01(c[1] * jitter);
      instanceColors[o + 2] = clamp01(c[2] * jitter);
      instanceColors[o + 3] = 1;
    }

    const record: FlockRecord = {
      system,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateFlockTransforms(record, 0);
    flockRecords.set(rawNode, record);
    out.feature("world.livingFlock");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = flockRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt, seconds } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.system.step(dt);
    updateFlockTransforms(record, seconds);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = flockRecords.get(rawNode);
    if (record) {
      record.dispose();
      flockRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 2. living-fireflies (`world.fireflies`)                                    */
/* -------------------------------------------------------------------------- */

interface FirefliesRecord {
  readonly field: KuramotoFirefliesField;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const firefliesRecords = new WeakMap<object, FirefliesRecord>();

function updateFirefliesBuffers(record: FirefliesRecord): void {
  const { field, instanceTransforms, instanceColors } = record;
  const count = field.count;
  const pos = field.positions;
  const intensities = field.intensities;
  const sizes = field.sizes;
  const [cr, cg, cb] = field.color;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const pulse = clamp01(intensities[i] ?? 0.5);
    const scale = Math.max(0.45, (sizes[i] ?? 0.08) * 14) * (0.55 + 0.85 * pulse);
    writeMatrixTRS(instanceTransforms, i * 16, pos[p]!, pos[p + 1]!, pos[p + 2]!, 0, 0, 0, scale, scale, scale);
    const glow = 0.25 + 0.75 * pulse;
    const c = i * 4;
    instanceColors[c] = clamp01(cr * glow);
    instanceColors[c + 1] = clamp01(cg * glow);
    instanceColors[c + 2] = clamp01(cb * glow);
    instanceColors[c + 3] = 1;
  }
}

export const livingFirefliesHandler: NodeHandler<{ readonly kind: "living-fireflies" }> = {
  kind: "living-fireflies",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldFirefliesNode;
    const opts = node.options ?? {};
    const count = clampCount(opts.count, 96, 384);
    const rgb = resolveLinearRgb3(opts.color, [0.85, 1.0, 0.32]);
    const field = new KuramotoFirefliesField({
      ...opts,
      count,
      color: rgb,
      ...(opts.area ? { area: [opts.area[0], opts.area[1], opts.area[2]] } : {})
    });
    for (let s = 0; s < 6; s += 1) field.step(0.04);

    const geometry = createUvSphereGeometry(0.065, 10, 8);
    const label = nodeLabel(node);
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [rgb[0], rgb[1], rgb[2], 1],
      emissiveColor: rgb,
      emissiveStrength: 2.6,
      metallic: 0,
      roughness: 0.22
    });
    // Per-instance colors modulate both albedo and HDR emissive pulse cleanly on WebGPU + WebGL2.
    setMaterialInstanceColorTarget(material, "both");

    const record: FirefliesRecord = {
      field,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors: new Float32Array(count * 4),
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateFirefliesBuffers(record);
    firefliesRecords.set(rawNode, record);
    out.feature("world.livingFireflies");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = firefliesRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.field.step(dt);
    updateFirefliesBuffers(record);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = firefliesRecords.get(rawNode);
    if (record) {
      record.dispose();
      firefliesRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 3. living-leaves (`world.leaves`)                                          */
/* -------------------------------------------------------------------------- */

interface LeavesRecord {
  readonly field: SwirlingLeavesField;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const leavesRecords = new WeakMap<object, LeavesRecord>();

const SPECIES_LEAF_PALETTES: Readonly<Record<string, readonly Rgb3[]>> = {
  oak: [
    [0.58, 0.30, 0.11],
    [0.68, 0.42, 0.14],
    [0.46, 0.24, 0.09],
    [0.74, 0.50, 0.16]
  ],
  maple: [
    [0.86, 0.18, 0.07],
    [0.94, 0.42, 0.08],
    [0.74, 0.11, 0.08],
    [0.96, 0.64, 0.12]
  ],
  birch: [
    [0.96, 0.80, 0.16],
    [0.90, 0.72, 0.14],
    [0.98, 0.88, 0.28],
    [0.78, 0.66, 0.16]
  ]
};

function updateLeavesTransforms(record: LeavesRecord): void {
  const { field, instanceTransforms } = record;
  const count = field.count;
  const pos = field.positions;
  const rot = field.rotations;
  const sizes = field.sizes;
  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const s = Math.max(0.12, (sizes[i] ?? 0.12) * 2.1);
    writeMatrixTRS(
      instanceTransforms,
      i * 16,
      pos[p]!, pos[p + 1]!, pos[p + 2]!,
      rot[p]!, rot[p + 1]!, rot[p + 2]!,
      s, s, s
    );
  }
}

export const livingLeavesHandler: NodeHandler<{ readonly kind: "living-leaves" }> = {
  kind: "living-leaves",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldLeavesNode;
    const opts = node.options ?? {};
    const count = clampCount(opts.count, 140, 384);
    const rawPreset = String(opts.preset ?? "autumn").toLowerCase();
    const simPreset: LeafPreset = (LEAF_PRESETS as readonly string[]).includes(rawPreset)
      ? (rawPreset as LeafPreset)
      : "autumn";

    const field = new SwirlingLeavesField({
      ...opts,
      preset: simPreset,
      count,
      ...(opts.windDirection ? { windDirection: [opts.windDirection[0], opts.windDirection[1], opts.windDirection[2]] } : {})
    });
    for (let s = 0; s < 4; s += 1) field.step(1 / 30);

    const geometry = createCurvedLeafGeometry();
    const label = nodeLabel(node);
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.02,
      roughness: 0.56,
      renderState: { cullMode: "none" }
    });

    const palette = SPECIES_LEAF_PALETTES[rawPreset] ?? field.config.palette;
    const instanceColors = new Float32Array(count * 4);
    const rng = mulberry32(field.seed ^ 0x4c454146);
    for (let i = 0; i < count; i += 1) {
      const c = palette[(field.paletteIndices[i] ?? i) % palette.length]!;
      const tint = 0.88 + rng() * 0.22;
      const o = i * 4;
      instanceColors[o] = clamp01(c[0] * tint);
      instanceColors[o + 1] = clamp01(c[1] * tint);
      instanceColors[o + 2] = clamp01(c[2] * tint);
      instanceColors[o + 3] = 1;
    }

    const record: LeavesRecord = {
      field,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateLeavesTransforms(record);
    leavesRecords.set(rawNode, record);
    out.feature("world.livingLeaves");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = leavesRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.field.step(dt);
    updateLeavesTransforms(record);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = leavesRecords.get(rawNode);
    if (record) {
      record.dispose();
      leavesRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 4. living-understory (`world.understory`)                                  */
/* -------------------------------------------------------------------------- */

interface UnderstoryLayerBatch {
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
}

interface UnderstoryRecord {
  readonly field: BotanicalUnderstoryField;
  readonly fernsBatch: UnderstoryLayerBatch | null;
  readonly shrubsBatch: UnderstoryLayerBatch | null;
  readonly ivyBatch: UnderstoryLayerBatch | null;
  readonly pebblesBatch: UnderstoryLayerBatch | null;
  readonly time: TimeTracker;
  dispose(): void;
}

const understoryRecords = new WeakMap<object, UnderstoryRecord>();

function updateUnderstorySway(record: UnderstoryRecord, elapsed: number): void {
  const { field, fernsBatch, ivyBatch } = record;
  if (fernsBatch) {
    for (let i = 0; i < field.ferns.length; i += 1) {
      const f = field.ferns[i]!;
      const swayX = Math.sin(elapsed * 1.4 + f.position[0] * 0.45 + f.yaw) * 0.06;
      const swayZ = Math.cos(elapsed * 1.15 + f.position[2] * 0.45) * 0.05;
      writeMatrixTRS(
        fernsBatch.instanceTransforms,
        i * 16,
        f.position[0], f.position[1], f.position[2],
        swayX, f.yaw, swayZ,
        f.scale, f.scale, f.scale
      );
    }
  }
  if (ivyBatch) {
    for (let i = 0; i < field.ivyTendrils.length; i += 1) {
      const t = field.ivyTendrils[i]!;
      const rx = Math.max(-0.35, Math.min(0.35, t.swayOffset[1] * 0.45));
      const rz = Math.max(-0.35, Math.min(0.35, -t.swayOffset[0] * 0.45));
      writeMatrixTRS(
        ivyBatch.instanceTransforms,
        i * 16,
        t.anchor[0], t.anchor[1], t.anchor[2],
        rx, t.swayPhase, rz,
        1.0, t.length, 1.0
      );
    }
  }
}

export const livingUnderstoryHandler: NodeHandler<{ readonly kind: "living-understory" }> = {
  kind: "living-understory",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldUnderstoryNode;
    const opts = (node.options ?? {}) as AuraWorldUnderstoryNode["options"] & {
      readonly radius?: number;
      readonly bounds?: readonly [number, number] | readonly [number, number, number];
    };
    let area: readonly [number, number] | undefined = opts.area;
    if (!area && typeof opts.radius === "number" && Number.isFinite(opts.radius) && opts.radius > 0) {
      area = [opts.radius * 2, opts.radius * 2];
    } else if (!area && Array.isArray(opts.bounds) && opts.bounds.length >= 2) {
      const bx = Number(opts.bounds[0]);
      const bz = Number(opts.bounds[opts.bounds.length >= 3 ? 2 : 1]);
      if (Number.isFinite(bx) && bx > 0 && Number.isFinite(bz) && bz > 0) area = [bx, bz];
    }

    const ferns = opts.ferns === 0 ? 0 : clampCount(opts.ferns, 96, 160);
    const shrubs = opts.shrubs === 0 ? 0 : clampCount(opts.shrubs, 48, 96);
    const hangingIvy = opts.hangingIvy ?? false;
    const ivyTendrils = hangingIvy ? clampCount(opts.ivyTendrils, 28, 48) : 0;

    const field = new BotanicalUnderstoryField({
      ...opts,
      ...(area ? { area } : {}),
      ferns,
      shrubs,
      hangingIvy,
      ivyTendrils
    });
    const baseLabel = nodeLabel(node);

    let fernsBatch: UnderstoryLayerBatch | null = null;
    if (field.ferns.length > 0) {
      const geometry = createFernRosetteGeometry();
      const material = new InstancedPBRMaterial({
        name: `${baseLabel}.ferns.mat`,
        baseColor: [1, 1, 1, 1],
        metallic: 0.02,
        roughness: 0.68,
        renderState: { cullMode: "none" }
      });
      const instanceTransforms = new Float32Array(field.ferns.length * 16);
      const instanceColors = new Float32Array(field.ferns.length * 4);
      for (let i = 0; i < field.ferns.length; i += 1) {
        const f = field.ferns[i]!;
        const c = i * 4;
        instanceColors[c] = clamp01(f.tint[0]);
        instanceColors[c + 1] = clamp01(f.tint[1]);
        instanceColors[c + 2] = clamp01(f.tint[2]);
        instanceColors[c + 3] = 1;
      }
      fernsBatch = { geometry, material, instanceTransforms, instanceColors, label: `${baseLabel}.ferns` };
    }

    let shrubsBatch: UnderstoryLayerBatch | null = null;
    if (field.shrubs.length > 0) {
      const geometry = createShrubClusterGeometry();
      const material = new InstancedPBRMaterial({
        name: `${baseLabel}.shrubs.mat`,
        baseColor: [1, 1, 1, 1],
        metallic: 0.02,
        roughness: 0.78
      });
      const instanceTransforms = new Float32Array(field.shrubs.length * 16);
      const instanceColors = new Float32Array(field.shrubs.length * 4);
      for (let i = 0; i < field.shrubs.length; i += 1) {
        const s = field.shrubs[i]!;
        writeMatrixTRS(
          instanceTransforms,
          i * 16,
          s.position[0], s.position[1], s.position[2],
          0, s.yaw, 0,
          s.scale, s.scale, s.scale
        );
        const c = i * 4;
        instanceColors[c] = clamp01(s.tint[0]);
        instanceColors[c + 1] = clamp01(s.tint[1]);
        instanceColors[c + 2] = clamp01(s.tint[2]);
        instanceColors[c + 3] = 1;
      }
      shrubsBatch = { geometry, material, instanceTransforms, instanceColors, label: `${baseLabel}.shrubs` };
    }

    let ivyBatch: UnderstoryLayerBatch | null = null;
    if (field.ivyTendrils.length > 0) {
      const geometry = createIvyTendrilGeometry();
      const material = new InstancedPBRMaterial({
        name: `${baseLabel}.ivy.mat`,
        baseColor: [1, 1, 1, 1],
        metallic: 0.02,
        roughness: 0.66,
        renderState: { cullMode: "none" }
      });
      const instanceTransforms = new Float32Array(field.ivyTendrils.length * 16);
      const instanceColors = new Float32Array(field.ivyTendrils.length * 4);
      for (let i = 0; i < field.ivyTendrils.length; i += 1) {
        const c = i * 4;
        instanceColors[c] = 0.16;
        instanceColors[c + 1] = 0.44 + (i % 4) * 0.04;
        instanceColors[c + 2] = 0.14;
        instanceColors[c + 3] = 1;
      }
      ivyBatch = { geometry, material, instanceTransforms, instanceColors, label: `${baseLabel}.ivy` };
    }

    // Grounded mossy pebbles scattered beneath the understory for rich forest-floor detail.
    const pebbleCount = Math.min(48, Math.max(12, Math.floor((field.ferns.length + field.shrubs.length) * 0.35)));
    const pebbleGeo = createBoulderGeometry();
    const pebbleMat = new InstancedPBRMaterial({
      name: `${baseLabel}.pebbles.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.04,
      roughness: 0.86
    });
    const pebbleTransforms = new Float32Array(pebbleCount * 16);
    const pebbleColors = new Float32Array(pebbleCount * 4);
    const rng = mulberry32(field.seed ^ 0x50454242);
    const heightAt = opts.heightAt ?? (() => 0);
    for (let i = 0; i < pebbleCount; i += 1) {
      const px = (rng() - 0.5) * field.area[0];
      const pz = (rng() - 0.5) * field.area[1];
      const py = heightAt(px, pz);
      const sc = 0.12 + rng() * 0.24;
      writeMatrixTRS(pebbleTransforms, i * 16, px, py, pz, 0, rng() * Math.PI * 2, 0, sc * 1.25, sc * 0.65, sc);
      const shade = 0.28 + rng() * 0.18;
      const c = i * 4;
      pebbleColors[c] = shade * 0.9;
      pebbleColors[c + 1] = shade * 1.06;
      pebbleColors[c + 2] = shade * 0.86;
      pebbleColors[c + 3] = 1;
    }
    const pebblesBatch: UnderstoryLayerBatch = {
      geometry: pebbleGeo,
      material: pebbleMat,
      instanceTransforms: pebbleTransforms,
      instanceColors: pebbleColors,
      label: `${baseLabel}.pebbles`
    };

    const record: UnderstoryRecord = {
      field,
      fernsBatch,
      shrubsBatch,
      ivyBatch,
      pebblesBatch,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        fernsBatch?.geometry.dispose();
        fernsBatch?.material.dispose();
        shrubsBatch?.geometry.dispose();
        shrubsBatch?.material.dispose();
        ivyBatch?.geometry.dispose();
        ivyBatch?.material.dispose();
        pebblesBatch.geometry.dispose();
        pebblesBatch.material.dispose();
      }
    };
    updateUnderstorySway(record, 0);
    understoryRecords.set(rawNode, record);
    out.feature("world.livingUnderstory");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = understoryRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt, seconds } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.field.step(dt, 0.8 + Math.sin(seconds * 0.7) * 0.4, 0.35);
    updateUnderstorySway(record, seconds);

    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [];
    for (const batch of [record.fernsBatch, record.shrubsBatch, record.ivyBatch, record.pebblesBatch]) {
      if (!batch) continue;
      items.push({
        geometry: batch.geometry,
        material: batch.material,
        ...draw,
        modelMatrix,
        instanceTransforms: batch.instanceTransforms,
        instanceColors: batch.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: batch.label
      });
    }
    if (items.length > 0) out.addItems(items);
  },
  dispose(rawNode) {
    const record = understoryRecords.get(rawNode);
    if (record) {
      record.dispose();
      understoryRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 5. living-crowd (`world.crowd`)                                            */
/* -------------------------------------------------------------------------- */

interface CrowdRecord {
  readonly controller: GpuCrowdController;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const crowdRecords = new WeakMap<object, CrowdRecord>();

function updateCrowdTransforms(record: CrowdRecord, elapsed: number): void {
  const { controller, instanceTransforms } = record;
  const count = controller.count;
  const pos = controller.positions;
  const yaws = controller.yaws;
  const scales = controller.scales;
  const phases = controller.phaseOffsets;
  const weights = controller.blendWeights;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const phase = (phases[i] ?? 0) * Math.PI * 2;
    const excitement = 0.45 + 0.55 * (weights[i] ?? 0.5);
    const cheerCycle = elapsed * 5.2 + phase;
    // Rhythmic stadium cheering bob + subtle energetic side sway.
    const hop = Math.max(0, Math.sin(cheerCycle)) * 0.14 * excitement;
    const sway = Math.sin(cheerCycle * 0.5) * 0.06 * excitement;
    const stretch = 1.0 + hop * 0.25;
    const s = scales[i] ?? 1.0;
    writeMatrixTRS(
      instanceTransforms,
      i * 16,
      pos[p]!, pos[p + 1]! + hop, pos[p + 2]!,
      0, yaws[i]!, sway,
      s, s * stretch, s
    );
  }
}

export const livingCrowdHandler: NodeHandler<{ readonly kind: "living-crowd" }> = {
  kind: "living-crowd",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraWorldCrowdNode;
    const opts = (node.options ?? {}) as AuraWorldCrowdNode["options"] & {
      readonly bounds?: AuraVec3 | { readonly min: AuraVec3; readonly max: AuraVec3 };
    };

    let seats: readonly (readonly [number, number, number])[] | undefined;
    if (opts.seats && opts.seats.length > 0) {
      const cap = Math.min(256, opts.seats.length);
      seats = opts.seats.slice(0, cap).map((s) => [s[0], s[1], s[2]] as const);
    } else if (opts.bounds) {
      const count = clampCount(opts.count, 96, 256);
      const bounds = opts.bounds;
      const minX = "min" in bounds ? bounds.min[0] : -Math.abs(bounds[0]);
      const maxX = "min" in bounds ? bounds.max[0] : Math.abs(bounds[0]);
      const minY = "min" in bounds ? bounds.min[1] : 0;
      const maxY = "min" in bounds ? bounds.max[1] : Math.abs(bounds[1]);
      const minZ = "min" in bounds ? bounds.min[2] : -Math.abs(bounds[2]);
      const maxZ = "min" in bounds ? bounds.max[2] : Math.abs(bounds[2]);
      const cols = Math.max(2, Math.ceil(Math.sqrt(count * 1.6)));
      const rows = Math.max(1, Math.ceil(count / cols));
      const generated: (readonly [number, number, number])[] = [];
      for (let i = 0; i < count; i += 1) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const u = cols > 1 ? col / (cols - 1) : 0.5;
        const v = rows > 1 ? row / (rows - 1) : 0.5;
        generated.push([
          minX + u * (maxX - minX),
          minY + v * Math.min(maxY - minY, rows * 0.45),
          minZ + v * (maxZ - minZ)
        ]);
      }
      seats = generated;
    }

    const count = seats ? seats.length : clampCount(opts.count, 96, 256);
    const controller = new GpuCrowdController({
      ...opts,
      count,
      ...(seats ? { seats } : {})
    });
    // Seed a travelling stadium wave so spectators have rich varied cheering energy.
    controller.triggerStadiumWave(0, 1.4, 1.1);
    controller.step(0.1);

    const mesh = createSpectatorProxyMesh();
    const geometry = buildIndexedPbrGeometry(mesh.positions, mesh.normals, mesh.indices);
    const label = nodeLabel(node);
    const material = new InstancedPBRMaterial({
      name: `${label}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.04,
      roughness: 0.68
    });

    const instanceColors = new Float32Array(count * 4);
    for (let i = 0; i < count; i += 1) {
      const t = i * 3;
      const c = i * 4;
      instanceColors[c] = clamp01(controller.tints[t] ?? 0.65);
      instanceColors[c + 1] = clamp01(controller.tints[t + 1] ?? 0.35);
      instanceColors[c + 2] = clamp01(controller.tints[t + 2] ?? 0.25);
      instanceColors[c + 3] = 1;
    }

    const record: CrowdRecord = {
      controller,
      geometry,
      material,
      instanceTransforms: new Float32Array(count * 16),
      instanceColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        geometry.dispose();
        material.dispose();
      }
    };
    updateCrowdTransforms(record, 0);
    crowdRecords.set(rawNode, record);
    out.feature("world.livingCrowd");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = crowdRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { dt, seconds } = stepTimeTracker(record.time, timeMs);
    if (dt > 0) record.controller.step(dt);
    updateCrowdTransforms(record, seconds);
    out.addItems([
      {
        geometry: record.geometry,
        material: record.material,
        ...drawStateOf(rawNode as never),
        modelMatrix: resolveNodeWorldMatrix(rawNode as never, handle),
        instanceTransforms: record.instanceTransforms,
        instanceColors: record.instanceColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: record.label
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = crowdRecords.get(rawNode);
    if (record) {
      record.dispose();
      crowdRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 6. flowerMeadow (`world.flowerMeadow`)                                     */
/* -------------------------------------------------------------------------- */

interface MeadowFlowerSlot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly height: number;
  readonly phase: number;
}

interface FlowerMeadowRecord {
  readonly field: FlowerMeadowField;
  readonly flowers: readonly MeadowFlowerSlot[];
  readonly tufts: readonly MeadowFlowerSlot[];
  readonly flowerGeometry: Geometry;
  readonly flowerMaterial: InstancedPBRMaterial;
  readonly flowerTransforms: Float32Array;
  readonly flowerColors: Float32Array;
  readonly tuftGeometry: Geometry;
  readonly tuftMaterial: InstancedPBRMaterial;
  readonly tuftTransforms: Float32Array;
  readonly tuftColors: Float32Array;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const flowerMeadowRecords = new WeakMap<object, FlowerMeadowRecord>();

function updateFlowerMeadowSway(record: FlowerMeadowRecord, elapsed: number): void {
  const [wdx, wdz] = record.field.windDirection;
  const windAmp = Math.min(0.42, record.field.windStrength * 0.22);

  for (let i = 0; i < record.flowers.length; i += 1) {
    const f = record.flowers[i]!;
    const gust = Math.sin(elapsed * 2.1 + f.x * 0.28 + f.z * 0.22 + f.phase) * windAmp;
    const rx = wdz * gust;
    const rz = -wdx * gust;
    const stemScale = Math.max(0.32, f.height * 1.45);
    writeMatrixTRS(
      record.flowerTransforms,
      i * 16,
      f.x, f.y, f.z,
      rx, f.yaw, rz,
      stemScale, stemScale, stemScale
    );
  }
  for (let i = 0; i < record.tufts.length; i += 1) {
    const t = record.tufts[i]!;
    const gust = Math.sin(elapsed * 1.9 + t.x * 0.26 + t.z * 0.24 + t.phase) * windAmp * 0.85;
    writeMatrixTRS(
      record.tuftTransforms,
      i * 16,
      t.x, t.y, t.z,
      wdz * gust, t.yaw, -wdx * gust,
      t.height, t.height, t.height
    );
  }
}

export const flowerMeadowHandler: NodeHandler<{ readonly kind: "flowerMeadow" }> = {
  kind: "flowerMeadow",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraFlowerMeadowNode;
    const opts = (node.options ?? {}) as AuraFlowerMeadowNode["options"] & { readonly radius?: number };
    const field = new FlowerMeadowField({
      ...(opts.budget !== undefined ? { budget: opts.budget } : {}),
      ...(opts.species !== undefined ? { species: opts.species } : {}),
      ...(opts.worldExtent !== undefined ? { worldExtent: opts.worldExtent } : {}),
      ...(opts.originX !== undefined ? { originX: opts.originX } : {}),
      ...(opts.originZ !== undefined ? { originZ: opts.originZ } : {}),
      ...(opts.windStrength !== undefined ? { windStrength: opts.windStrength } : {}),
      ...(opts.windDirection !== undefined ? { windDirection: opts.windDirection } : {}),
      ...(opts.lodDistances !== undefined ? { lodDistances: opts.lodDistances } : {}),
      ...(opts.heightAt !== undefined ? { heightAt: opts.heightAt } : {}),
      ...(opts.seed !== undefined ? { seed: opts.seed } : {})
    });

    const flowerCount = 280;
    const tuftCount = 220;
    const rng = mulberry32(field.seed ^ 0x4d454144);
    const palette = field.getSpeciesPalette();
    const heightAt = opts.heightAt ?? (() => 0);
    // Concentrate meadow sampling into a lush visible area around origin (honoring explicit radius / worldExtent).
    const effectiveSpan =
      typeof opts.radius === "number" && Number.isFinite(opts.radius) && opts.radius > 0
        ? opts.radius * 2
        : opts.worldExtent !== undefined
          ? Math.min(field.worldExtent, 96)
          : 36;
    const halfSpan = effectiveSpan * 0.5;
    const ox = field.originX;
    const oz = field.originZ;

    const flowers: MeadowFlowerSlot[] = [];
    const flowerColors = new Float32Array(flowerCount * 4);
    for (let i = 0; i < flowerCount; i += 1) {
      const tx = Math.floor(rng() * field.tileGrid);
      const tz = Math.floor(rng() * field.tileGrid);
      const sampled = field.sampleFlower(tx, tz, i, 0);
      const fx = ox + (rng() - 0.5) * effectiveSpan;
      const fz = oz + (rng() - 0.5) * effectiveSpan;
      const fy = heightAt(fx, fz);
      const sp = palette[sampled.speciesIndex % palette.length]!;
      flowers.push({
        x: fx,
        y: fy,
        z: fz,
        yaw: sampled.yawRad,
        height: sampled.height,
        phase: rng() * Math.PI * 2
      });
      const c = i * 4;
      const v = 0.9 + rng() * 0.18;
      flowerColors[c] = clamp01(sp.petalColor[0] * v);
      flowerColors[c + 1] = clamp01(sp.petalColor[1] * v);
      flowerColors[c + 2] = clamp01(sp.petalColor[2] * v);
      flowerColors[c + 3] = 1;
    }

    const tufts: MeadowFlowerSlot[] = [];
    const tuftColors = new Float32Array(tuftCount * 4);
    for (let i = 0; i < tuftCount; i += 1) {
      const gx = ox + (rng() * 2 - 1) * halfSpan;
      const gz = oz + (rng() * 2 - 1) * halfSpan;
      const gy = heightAt(gx, gz);
      tufts.push({
        x: gx,
        y: gy,
        z: gz,
        yaw: rng() * Math.PI * 2,
        height: 0.75 + rng() * 0.7,
        phase: rng() * Math.PI * 2
      });
      const c = i * 4;
      const gVar = 0.85 + rng() * 0.3;
      tuftColors[c] = clamp01(0.18 * gVar);
      tuftColors[c + 1] = clamp01(0.46 * gVar);
      tuftColors[c + 2] = clamp01(0.12 * gVar);
      tuftColors[c + 3] = 1;
    }

    const label = nodeLabel(node);
    const flowerGeometry = createWildflowerBlossomGeometry();
    const flowerMaterial = new InstancedPBRMaterial({
      name: `${label}.blossoms.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.02,
      roughness: 0.56,
      renderState: { cullMode: "none" }
    });
    const tuftGeometry = createGrassTuftGeometry();
    const tuftMaterial = new InstancedPBRMaterial({
      name: `${label}.tufts.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.02,
      roughness: 0.74,
      renderState: { cullMode: "none" }
    });

    const record: FlowerMeadowRecord = {
      field,
      flowers,
      tufts,
      flowerGeometry,
      flowerMaterial,
      flowerTransforms: new Float32Array(flowerCount * 16),
      flowerColors,
      tuftGeometry,
      tuftMaterial,
      tuftTransforms: new Float32Array(tuftCount * 16),
      tuftColors,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        flowerGeometry.dispose();
        flowerMaterial.dispose();
        tuftGeometry.dispose();
        tuftMaterial.dispose();
      }
    };
    updateFlowerMeadowSway(record, 0);
    flowerMeadowRecords.set(rawNode, record);
    out.feature("world.flowerMeadow");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = flowerMeadowRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    updateFlowerMeadowSway(record, seconds);
    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    out.addItems([
      {
        geometry: record.tuftGeometry,
        material: record.tuftMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.tuftTransforms,
        instanceColors: record.tuftColors,
        castShadow: false,
        receiveShadow: true,
        frustumCulled: false,
        label: `${record.label}.tufts`
      } satisfies RenderItem,
      {
        geometry: record.flowerGeometry,
        material: record.flowerMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.flowerTransforms,
        instanceColors: record.flowerColors,
        castShadow: true,
        receiveShadow: true,
        frustumCulled: false,
        label: `${record.label}.blossoms`
      } satisfies RenderItem
    ]);
  },
  dispose(rawNode) {
    const record = flowerMeadowRecords.get(rawNode);
    if (record) {
      record.dispose();
      flowerMeadowRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 7. neon-sign (`prefabs.neonSign`)                                          */
/* -------------------------------------------------------------------------- */

interface NeonSignRecord {
  readonly spec: NeonSignSpec;
  readonly tubeGeometry: Geometry;
  readonly tubeMaterial: PBRMaterial;
  readonly baseEmissive: number;
  readonly backingGeometry: Geometry | null;
  readonly backingMaterial: PBRMaterial | null;
  readonly pointLight: PointLight | null;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const neonSignRecords = new WeakMap<object, NeonSignRecord>();

export const neonSignHandler: NodeHandler<{ readonly kind: "neon-sign" }> = {
  kind: "neon-sign",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraNeonSignNode;
    const opts = node.options ?? { text: "AURA" };
    const colorRgb = resolveLinearRgb3(opts.color, [1.0, 0.12, 0.45]);
    const text = typeof opts.text === "string" && opts.text.trim().length > 0 ? opts.text : "AURA";
    const spec = createNeonSignSpec({
      ...opts,
      text,
      color: colorRgb
    });

    const tubeGeometry = buildIndexedPbrGeometry(
      spec.tubeGeometry.positions,
      spec.tubeGeometry.normals,
      spec.tubeGeometry.indices
    );
    const label = nodeLabel(node);
    const baseEmissive = Math.max(2.4, Math.min(10, spec.emissive));
    const tubeMaterial = new PBRMaterial({
      name: `${label}.tubes.mat`,
      baseColor: [spec.colorLinear[0], spec.colorLinear[1], spec.colorLinear[2], 1],
      emissiveColor: spec.colorLinear,
      emissiveStrength: baseEmissive,
      metallic: 0.05,
      roughness: 0.15
    });

    let backingGeometry: Geometry | null = null;
    let backingMaterial: PBRMaterial | null = null;
    if (spec.backingGeometry && spec.backingGeometry.vertexCount > 0) {
      backingGeometry = buildIndexedPbrGeometry(
        spec.backingGeometry.positions,
        spec.backingGeometry.normals,
        spec.backingGeometry.indices
      );
      backingMaterial = new PBRMaterial({
        name: `${label}.backing.mat`,
        baseColor: [0.05, 0.055, 0.07, 1],
        metallic: 0.72,
        roughness: 0.42
      });
    }

    const pointLight = spec.tubeLight ? new PointLight(`${label}.light`) : null;
    const record: NeonSignRecord = {
      spec,
      tubeGeometry,
      tubeMaterial,
      baseEmissive,
      backingGeometry,
      backingMaterial,
      pointLight,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        tubeGeometry.dispose();
        tubeMaterial.dispose();
        backingGeometry?.dispose();
        backingMaterial?.dispose();
      }
    };
    neonSignRecords.set(rawNode, record);
    out.feature("world.neonSign");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = neonSignRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    const flicker = record.spec.sampleFlicker(seconds);
    const mult = Math.max(0.08, flicker.intensityMultiplier);
    record.tubeMaterial.setParameter("u_emissiveStrength", record.baseEmissive * mult);

    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [];
    if (record.backingGeometry && record.backingMaterial) {
      items.push({
        geometry: record.backingGeometry,
        material: record.backingMaterial,
        ...draw,
        modelMatrix,
        castShadow: true,
        receiveShadow: true,
        label: `${record.label}.backing`
      });
    }
    items.push({
      geometry: record.tubeGeometry,
      material: record.tubeMaterial,
      ...draw,
      modelMatrix,
      castShadow: false,
      receiveShadow: false,
      label: `${record.label}.tubes`
    });
    out.addItems(items);

    if (record.pointLight && record.spec.tubeLight) {
      const localPos = record.spec.tubeLight.position;
      const worldPos = transformPointMat4(modelMatrix, localPos[0], localPos[1], localPos[2] + 0.35);
      const light: CollectedLight = {
        kind: "point",
        color: record.spec.colorLinear,
        intensity: Math.max(0.2, Math.min(8, record.spec.tubeLight.intensity * 0.55 * mult)),
        position: worldPos,
        direction: [0, 0, 1],
        range: Math.max(6, record.spec.bounds.width * 3.5),
        spotAngle: 0,
        penumbra: 0,
        decay: 2,
        castsShadow: false,
        layerMask: 1,
        source: record.pointLight
      };
      out.addLights([light]);
    }
  },
  dispose(rawNode) {
    const record = neonSignRecords.get(rawNode);
    if (record) {
      record.dispose();
      neonSignRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 8. branchingLightning (`effects.lightning`)                                */
/* -------------------------------------------------------------------------- */

interface LightningRecord {
  readonly bolt: LightningBoltGeometry;
  readonly ribbonGeometry: Geometry;
  readonly ribbonMaterial: PBRMaterial;
  readonly baseEmissive: number;
  readonly decalGeometry: Geometry | null;
  readonly decalMaterial: PBRMaterial | null;
  readonly decalMatrix: Float32Array | null;
  readonly flashLight: PointLight;
  readonly midpoint: readonly [number, number, number];
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const lightningRecords = new WeakMap<object, LightningRecord>();

export const branchingLightningHandler: NodeHandler<{ readonly kind: "branchingLightning" }> = {
  kind: "branchingLightning",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraLightningNode;
    const opts = node.options ?? { from: [0, 18, 0] as const, to: [0.8, 0, -0.5] as const };
    const from: AuraVec3 = opts.from ?? [0, 18, 0];
    const to: AuraVec3 = opts.to ?? [0.8, 0, -0.5];
    const colorRgb = resolveLinearRgb3(opts.color, [0.76, 0.90, 1.0]);
    const bolt = generateLightningBolt({
      from,
      to,
      ...(opts.branches !== undefined ? { branches: opts.branches } : {}),
      ...(opts.jitter !== undefined ? { jitter: opts.jitter } : {}),
      ...(opts.subdivisions !== undefined ? { subdivisions: opts.subdivisions } : {}),
      ...(opts.baseRadius !== undefined ? { baseRadius: opts.baseRadius } : {}),
      ...(opts.flashIntensity !== undefined ? { flashIntensity: opts.flashIntensity } : {}),
      color: colorRgb,
      ...(opts.groundDecal !== undefined ? { groundDecal: opts.groundDecal } : {}),
      ...(opts.maxBranchDepth !== undefined ? { maxBranchDepth: opts.maxBranchDepth } : {}),
      ...(opts.seed !== undefined ? { seed: opts.seed } : {})
    });

    const ribbon = buildLightningRibbonMesh(bolt);
    const ribbonGeometry = buildIndexedPbrGeometry(ribbon.positions, ribbon.normals, ribbon.indices);
    const label = nodeLabel(node);
    const baseEmissive = 3.2;
    const ribbonMaterial = new PBRMaterial({
      name: `${label}.bolt.mat`,
      baseColor: [colorRgb[0], colorRgb[1], colorRgb[2], 1],
      emissiveColor: colorRgb,
      emissiveStrength: baseEmissive,
      metallic: 0,
      roughness: 0.1,
      renderState: { cullMode: "none" }
    });

    let decalGeometry: Geometry | null = null;
    let decalMaterial: PBRMaterial | null = null;
    let decalMatrix: Float32Array | null = null;
    if (bolt.groundDecal) {
      decalGeometry = createDiscGeometry(Math.max(0.6, bolt.groundDecal.radius * 0.45), 20);
      decalMaterial = new PBRMaterial({
        name: `${label}.scorch.mat`,
        baseColor: [0.12, 0.14, 0.18, 1],
        emissiveColor: [colorRgb[0] * 0.65, colorRgb[1] * 0.72, colorRgb[2]],
        emissiveStrength: 1.4,
        metallic: 0.1,
        roughness: 0.85
      });
      decalMatrix = new Float32Array(16);
      writeMatrixTRS(
        decalMatrix,
        0,
        bolt.groundDecal.position[0],
        bolt.groundDecal.position[1] + 0.02,
        bolt.groundDecal.position[2],
        0, 0, 0,
        1, 1, 1
      );
    }

    const midpoint: readonly [number, number, number] = [
      (from[0] + to[0]) * 0.5,
      (from[1] + to[1]) * 0.5,
      (from[2] + to[2]) * 0.5
    ];
    const record: LightningRecord = {
      bolt,
      ribbonGeometry,
      ribbonMaterial,
      baseEmissive,
      decalGeometry,
      decalMaterial,
      decalMatrix,
      flashLight: new PointLight(`${label}.flash`),
      midpoint,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        ribbonGeometry.dispose();
        ribbonMaterial.dispose();
        decalGeometry?.dispose();
        decalMaterial?.dispose();
      }
    };
    lightningRecords.set(rawNode, record);
    out.feature("vfx.branchingLightning");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = lightningRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    // Keep the plasma bolt brightly crackling with energetic electric surges across any capture time.
    const surge = 0.78 + 0.34 * Math.abs(Math.sin(seconds * 19.0 + 0.6) * Math.cos(seconds * 7.3));
    record.ribbonMaterial.setParameter("u_emissiveStrength", record.baseEmissive * surge);
    if (record.decalMaterial) record.decalMaterial.setParameter("u_emissiveStrength", 1.2 * surge);

    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [
      {
        geometry: record.ribbonGeometry,
        material: record.ribbonMaterial,
        ...draw,
        modelMatrix,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${record.label}.bolt`
      }
    ];
    if (record.decalGeometry && record.decalMaterial && record.decalMatrix) {
      items.push({
        geometry: record.decalGeometry,
        material: record.decalMaterial,
        ...draw,
        modelMatrix: record.decalMatrix,
        castShadow: false,
        receiveShadow: true,
        label: `${record.label}.scorch`
      });
    }
    out.addItems(items);

    const lightPos = transformPointMat4(modelMatrix, record.midpoint[0], record.midpoint[1], record.midpoint[2]);
    const light: CollectedLight = {
      kind: "point",
      color: record.bolt.color,
      intensity: Math.min(12, Math.max(1.2, record.bolt.flashIntensity * 0.55 * surge)),
      position: lightPos,
      direction: [0, -1, 0],
      range: 36,
      spotAngle: 0,
      penumbra: 0,
      decay: 2,
      castsShadow: false,
      layerMask: 1,
      source: record.flashLight
    };
    out.addLights([light]);
  },
  dispose(rawNode) {
    const record = lightningRecords.get(rawNode);
    if (record) {
      record.dispose();
      lightningRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 9. snowCover (`world.snowCover`)                                           */
/* -------------------------------------------------------------------------- */

interface GlintPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly phase: number;
  readonly baseScale: number;
}

interface SnowCoverRecord {
  readonly system: SnowAccumulationSystem;
  readonly crustGeometry: Geometry;
  readonly crustMaterial: PBRMaterial;
  readonly glintGeometry: Geometry | null;
  readonly glintMaterial: InstancedPBRMaterial | null;
  readonly glintTransforms: Float32Array | null;
  readonly glintColors: Float32Array | null;
  readonly glints: readonly GlintPoint[];
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const snowCoverRecords = new WeakMap<object, SnowCoverRecord>();

function updateSparkleGlints(
  glints: readonly GlintPoint[],
  transforms: Float32Array,
  colors: Float32Array,
  tint: Rgb3,
  elapsed: number
): void {
  for (let i = 0; i < glints.length; i += 1) {
    const g = glints[i]!;
    const tw = 0.5 + 0.5 * Math.sin(elapsed * 3.4 + g.phase);
    const sparkle = tw * tw * tw;
    const sc = g.baseScale * (0.45 + 1.15 * sparkle);
    writeMatrixTRS(transforms, i * 16, g.x, g.y, g.z, 0, elapsed * 0.6 + g.phase, 0, sc, sc, sc);
    const c = i * 4;
    const lum = 0.35 + 0.65 * sparkle;
    colors[c] = clamp01(tint[0] * lum);
    colors[c + 1] = clamp01(tint[1] * lum);
    colors[c + 2] = clamp01(tint[2] * lum);
    colors[c + 3] = 1;
  }
}

export const snowCoverHandler: NodeHandler<{ readonly kind: "snowCover" }> = {
  kind: "snowCover",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraSnowCoverNode;
    const opts = node.options ?? {};
    const system = new SnowAccumulationSystem({
      ...(opts.amount !== undefined ? { amount: opts.amount } : {}),
      ...(opts.slopeBias !== undefined ? { slopeBias: opts.slopeBias } : {}),
      ...(opts.windDirection !== undefined ? { windDirection: opts.windDirection } : {}),
      ...(opts.sparkle !== undefined ? { sparkle: opts.sparkle } : {}),
      ...(opts.trails !== undefined ? { trails: opts.trails } : {}),
      ...(opts.meltRate !== undefined ? { meltRate: opts.meltRate } : {}),
      ...(opts.season !== undefined ? { season: opts.season } : {}),
      ...(opts.seasonPhase !== undefined ? { seasonPhase: opts.seasonPhase } : {}),
      ...(opts.resolution !== undefined ? { resolution: opts.resolution } : {}),
      ...(opts.span !== undefined ? { span: opts.span } : {}),
      ...(opts.maxDepth !== undefined ? { maxDepth: opts.maxDepth } : {}),
      ...(opts.rimHeight !== undefined ? { rimHeight: opts.rimHeight } : {})
    });

    const span = Math.max(6, Math.min(64, system.span));
    const half = span * 0.5;
    const segs = 40;
    const coverScale = Math.max(0.18, system.effectiveSnowAmount);
    const [wx, , wz] = system.windDirection;
    const wLen = Math.hypot(wx, wz) || 1;
    const wdx = wx / wLen, wdz = wz / wLen;

    const snowHeight = (x: number, z: number): number => {
      const along = x * wdx + z * wdz;
      const across = -x * wdz + z * wdx;
      const drift =
        Math.sin(along * 0.16 + Math.cos(across * 0.12) * 1.1) * 0.24 +
        Math.cos(across * 0.22 - along * 0.08) * 0.14 +
        Math.sin((x + z) * 0.45) * 0.04;
      const footprint = system.sampleAt(x, z).netHeight;
      return 0.02 + Math.max(0, (0.18 + drift * 0.55) * coverScale + footprint);
    };

    const vertCount = (segs + 1) * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);
    const eps = span / segs;

    let cursor = 0;
    for (let j = 0; j <= segs; j += 1) {
      const z = -half + (j / segs) * span;
      for (let i = 0; i <= segs; i += 1) {
        const x = -half + (i / segs) * span;
        const y = snowHeight(x, z);
        const hx = (snowHeight(x + eps, z) - snowHeight(x - eps, z)) / (2 * eps);
        const hz = (snowHeight(x, z + eps) - snowHeight(x, z - eps)) / (2 * eps);
        const inv = 1 / Math.hypot(-hx, 1, -hz);
        const nx = -hx * inv, ny = inv, nz = -hz * inv;

        const p = cursor * 3;
        positions[p] = x; positions[p + 1] = y; positions[p + 2] = z;
        normals[p] = nx; normals[p + 1] = ny; normals[p + 2] = nz;

        const cover = system.evaluateSurfaceCover([nx, ny, nz]);
        const crest = clamp01((y - 0.02) / (0.35 * coverScale + 0.05));
        const blend = clamp01(0.45 + 0.55 * crest * (0.6 + 0.4 * cover));
        const c = cursor * 4;
        // Crisp sunlit snow crests transitioning to cool glacier-blue drift troughs.
        colors[c] = 0.78 + 0.19 * blend;
        colors[c + 1] = 0.85 + 0.13 * blend;
        colors[c + 2] = 0.94 + 0.06 * blend;
        colors[c + 3] = 1;
        cursor += 1;
      }
    }

    const indices: number[] = [];
    const stride = segs + 1;
    for (let j = 0; j < segs; j += 1) {
      for (let i = 0; i < segs; i += 1) {
        const a = j * stride + i;
        indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }

    const label = nodeLabel(node);
    const crustGeometry = buildIndexedPbrGeometry(positions, normals, indices, colors);
    const crustMaterial = new PBRMaterial({
      name: `${label}.crust.mat`,
      baseColor: [1, 1, 1, 1],
      vertexColors: "on",
      metallic: 0.02,
      roughness: 0.44,
      clearcoatFactor: 0.24,
      clearcoatRoughnessFactor: 0.18
    });

    const glintCount = system.sparkle > 0.01 ? 160 : 0;
    let glintGeometry: Geometry | null = null;
    let glintMaterial: InstancedPBRMaterial | null = null;
    let glintTransforms: Float32Array | null = null;
    let glintColors: Float32Array | null = null;
    const glints: GlintPoint[] = [];

    if (glintCount > 0) {
      const rng = mulberry32(0x534e4f57);
      for (let i = 0; i < glintCount; i += 1) {
        const gx = (rng() - 0.5) * span * 0.92;
        const gz = (rng() - 0.5) * span * 0.92;
        glints.push({
          x: gx,
          y: snowHeight(gx, gz) + 0.018,
          z: gz,
          phase: rng() * Math.PI * 2,
          baseScale: 0.028 + rng() * 0.032
        });
      }
      glintGeometry = createCrystalGlintGeometry(1.0);
      glintMaterial = new InstancedPBRMaterial({
        name: `${label}.sparkle.mat`,
        baseColor: [0.92, 0.97, 1.0, 1],
        emissiveColor: [0.85, 0.94, 1.0],
        emissiveStrength: Math.max(1.2, 2.0 * system.sparkle),
        metallic: 0.1,
        roughness: 0.12
      });
      setMaterialInstanceColorTarget(glintMaterial, "both");
      glintTransforms = new Float32Array(glintCount * 16);
      glintColors = new Float32Array(glintCount * 4);
      updateSparkleGlints(glints, glintTransforms, glintColors, [0.88, 0.95, 1.0], 0);
    }

    const record: SnowCoverRecord = {
      system,
      crustGeometry,
      crustMaterial,
      glintGeometry,
      glintMaterial,
      glintTransforms,
      glintColors,
      glints,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        crustGeometry.dispose();
        crustMaterial.dispose();
        glintGeometry?.dispose();
        glintMaterial?.dispose();
      }
    };
    snowCoverRecords.set(rawNode, record);
    out.feature("world.snowCover");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = snowCoverRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [
      {
        geometry: record.crustGeometry,
        material: record.crustMaterial,
        ...draw,
        modelMatrix,
        castShadow: false,
        receiveShadow: true,
        label: `${record.label}.crust`
      }
    ];
    if (record.glintGeometry && record.glintMaterial && record.glintTransforms && record.glintColors) {
      updateSparkleGlints(record.glints, record.glintTransforms, record.glintColors, [0.88, 0.95, 1.0], seconds);
      items.push({
        geometry: record.glintGeometry,
        material: record.glintMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.glintTransforms,
        instanceColors: record.glintColors,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${record.label}.sparkle`
      });
    }
    out.addItems(items);
  },
  dispose(rawNode) {
    const record = snowCoverRecords.get(rawNode);
    if (record) {
      record.dispose();
      snowCoverRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 10. aeolianSurface (`world.aeolianSurface`)                                */
/* -------------------------------------------------------------------------- */

interface AeolianRecord {
  readonly system: AeolianSurfaceSystem;
  readonly duneGeometry: Geometry;
  readonly duneMaterial: PBRMaterial;
  readonly glintGeometry: Geometry | null;
  readonly glintMaterial: InstancedPBRMaterial | null;
  readonly glintTransforms: Float32Array | null;
  readonly glintColors: Float32Array | null;
  readonly glints: readonly GlintPoint[];
  readonly glintTint: Rgb3;
  readonly label: string;
  readonly time: TimeTracker;
  dispose(): void;
}

const aeolianRecords = new WeakMap<object, AeolianRecord>();

export const aeolianSurfaceHandler: NodeHandler<{ readonly kind: "aeolianSurface" }> = {
  kind: "aeolianSurface",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    const node = rawNode as unknown as AuraAeolianSurfaceNode;
    const opts = (node.options ?? { biome: "sand" }) as AuraAeolianSurfaceNode["options"] & { readonly span?: number };
    const biome = opts.biome === "snow" ? "snow" : "sand";
    const system = new AeolianSurfaceSystem({
      biome,
      ...(opts.glints !== undefined ? { glints: opts.glints } : {}),
      ...(opts.gusts !== undefined ? { gusts: opts.gusts } : {}),
      ...(opts.wind !== undefined ? { wind: opts.wind } : {}),
      ...(opts.rippleFrequency !== undefined ? { rippleFrequency: opts.rippleFrequency } : {}),
      ...(opts.rippleAmplitude !== undefined ? { rippleAmplitude: opts.rippleAmplitude } : {}),
      ...(opts.glintIntensity !== undefined ? { glintIntensity: opts.glintIntensity } : {}),
      ...(opts.seed !== undefined ? { seed: opts.seed } : {})
    });

    const span = Math.max(8, Math.min(64, typeof opts.span === "number" && Number.isFinite(opts.span) ? opts.span : 40));
    const half = span * 0.5;
    const segs = 48;
    const [wx, wz] = system.windDirXZ;
    const cx = -wz, cz = wx;
    const rippleAmp = Math.max(0.03, system.rippleAmplitude * 0.28);
    const rippleFreq = Math.min(4.2, Math.max(1.2, system.rippleFrequency * 0.32));

    const duneHeight = (x: number, z: number): number => {
      const along = x * wx + z * wz;
      const across = x * cx + z * cz;
      // Sweeping asymmetric barchan dune crest + wind-transverse aeolian ripples.
      const ridgePhase = along * 0.14 + Math.sin(across * 0.09) * 1.35;
      const macroDune = (Math.sin(ridgePhase) + 0.28 * Math.sin(ridgePhase * 2.0 + 0.6)) * 0.95;
      const microPhase = along * rippleFreq + Math.sin(across * 0.45) * 0.85;
      const microRipple = (Math.sin(microPhase) + 0.32 * Math.sin(microPhase * 2.0 + 0.5)) * rippleAmp;
      return Math.max(0, 0.95 + macroDune + microRipple);
    };

    const vertCount = (segs + 1) * (segs + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 4);
    const eps = span / segs;

    let cursor = 0;
    for (let j = 0; j <= segs; j += 1) {
      const z = -half + (j / segs) * span;
      for (let i = 0; i <= segs; i += 1) {
        const x = -half + (i / segs) * span;
        const y = duneHeight(x, z);
        const hx = (duneHeight(x + eps, z) - duneHeight(x - eps, z)) / (2 * eps);
        const hz = (duneHeight(x, z + eps) - duneHeight(x, z - eps)) / (2 * eps);
        const inv = 1 / Math.hypot(-hx, 1, -hz);
        const geoN: readonly [number, number, number] = [-hx * inv, inv, -hz * inv];
        const sample = system.sampleSurface([x, y, z], geoN, [0, 0.7, 0.7], [0.4, 0.85, 0.3], 0);
        const rn = sample.rippleNormal;

        const p = cursor * 3;
        positions[p] = x; positions[p + 1] = y; positions[p + 2] = z;
        normals[p] = rn[0]; normals[p + 1] = rn[1]; normals[p + 2] = rn[2];

        const crest = clamp01(y / 2.2);
        const stoss = sample.windExposure;
        const t = clamp01(0.35 + 0.45 * crest + 0.2 * stoss);
        const c = cursor * 4;
        if (biome === "sand") {
          // Warm sunlit golden sand crests fading to rich terracotta-ochre leeward slipfaces.
          colors[c] = 0.72 + 0.24 * t;
          colors[c + 1] = 0.50 + 0.28 * t;
          colors[c + 2] = 0.24 + 0.22 * t;
        } else {
          // Wind-sculpted snow sastrugi crests fading to arctic powder-blue shadows.
          colors[c] = 0.74 + 0.22 * t;
          colors[c + 1] = 0.82 + 0.15 * t;
          colors[c + 2] = 0.93 + 0.07 * t;
        }
        colors[c + 3] = 1;
        cursor += 1;
      }
    }

    const indices: number[] = [];
    const stride = segs + 1;
    for (let j = 0; j < segs; j += 1) {
      for (let i = 0; i < segs; i += 1) {
        const a = j * stride + i;
        indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    }

    const label = nodeLabel(node);
    const duneGeometry = buildIndexedPbrGeometry(positions, normals, indices, colors);
    const duneMaterial = new PBRMaterial({
      name: `${label}.dune.mat`,
      baseColor: [1, 1, 1, 1],
      vertexColors: "on",
      metallic: 0.03,
      roughness: biome === "sand" ? 0.68 : 0.42,
      ...(biome === "snow" ? { clearcoatFactor: 0.22, clearcoatRoughnessFactor: 0.2 } : {})
    });

    const glintTint: Rgb3 = biome === "sand" ? [1.0, 0.92, 0.68] : [0.86, 0.95, 1.0];
    const glintCount = system.glints ? 160 : 0;
    let glintGeometry: Geometry | null = null;
    let glintMaterial: InstancedPBRMaterial | null = null;
    let glintTransforms: Float32Array | null = null;
    let glintColors: Float32Array | null = null;
    const glints: GlintPoint[] = [];

    if (glintCount > 0) {
      const rng = mulberry32(system.seed ^ 0x474c494e);
      for (let i = 0; i < glintCount; i += 1) {
        const gx = (rng() - 0.5) * span * 0.92;
        const gz = (rng() - 0.5) * span * 0.92;
        glints.push({
          x: gx,
          y: duneHeight(gx, gz) + 0.025,
          z: gz,
          phase: rng() * Math.PI * 2,
          baseScale: 0.03 + rng() * 0.035
        });
      }
      glintGeometry = createCrystalGlintGeometry(1.0);
      glintMaterial = new InstancedPBRMaterial({
        name: `${label}.glints.mat`,
        baseColor: [glintTint[0], glintTint[1], glintTint[2], 1],
        emissiveColor: glintTint,
        emissiveStrength: Math.max(1.4, 1.8 * system.glintIntensity),
        metallic: 0.15,
        roughness: 0.12
      });
      setMaterialInstanceColorTarget(glintMaterial, "both");
      glintTransforms = new Float32Array(glintCount * 16);
      glintColors = new Float32Array(glintCount * 4);
      updateSparkleGlints(glints, glintTransforms, glintColors, glintTint, 0);
    }

    const record: AeolianRecord = {
      system,
      duneGeometry,
      duneMaterial,
      glintGeometry,
      glintMaterial,
      glintTransforms,
      glintColors,
      glints,
      glintTint,
      label,
      time: { lastSeconds: null, elapsed: 0 },
      dispose() {
        duneGeometry.dispose();
        duneMaterial.dispose();
        glintGeometry?.dispose();
        glintMaterial?.dispose();
      }
    };
    aeolianRecords.set(rawNode, record);
    out.feature("world.aeolianSurface");
  },
  update(rawNode, handle, _ctx, out, timeMs) {
    const record = aeolianRecords.get(rawNode);
    if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle)) return;
    const { seconds } = stepTimeTracker(record.time, timeMs);
    const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
    const draw = drawStateOf(rawNode as never);
    const items: RenderItem[] = [
      {
        geometry: record.duneGeometry,
        material: record.duneMaterial,
        ...draw,
        modelMatrix,
        castShadow: false,
        receiveShadow: true,
        label: `${record.label}.dune`
      }
    ];
    if (record.glintGeometry && record.glintMaterial && record.glintTransforms && record.glintColors) {
      updateSparkleGlints(record.glints, record.glintTransforms, record.glintColors, record.glintTint, seconds);
      items.push({
        geometry: record.glintGeometry,
        material: record.glintMaterial,
        ...draw,
        modelMatrix,
        instanceTransforms: record.glintTransforms,
        instanceColors: record.glintColors,
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false,
        label: `${record.label}.glints`
      });
    }
    out.addItems(items);
  },
  dispose(rawNode) {
    const record = aeolianRecords.get(rawNode);
    if (record) {
      record.dispose();
      aeolianRecords.delete(rawNode);
    }
  }
};

/* -------------------------------------------------------------------------- */
/* 11. pcg-biome-graph & pcg alias (`world.pcg`)                              */
/* -------------------------------------------------------------------------- */

type PcgArchetype = "boulder" | "shrub" | "tree" | "post" | "rail";

interface PcgArchetypeBatch {
  readonly archetype: PcgArchetype;
  readonly geometry: Geometry;
  readonly material: InstancedPBRMaterial;
  readonly instanceTransforms: Float32Array;
  readonly instanceColors: Float32Array;
  readonly label: string;
}

interface PcgRecord {
  readonly batches: readonly PcgArchetypeBatch[];
  dispose(): void;
}

const pcgRecords = new WeakMap<object, PcgRecord>();

function classifyPcgArchetype(point: PcgScatteredPoint): PcgArchetype {
  if (point.kind === "rail" || point.kind === "deck") return "rail";
  if (point.kind === "post") return "post";
  const key = `${point.assetId} ${point.biomeId}`.toLowerCase();
  if (/rock|boulder|stone|cliff|pebble|cairn|mineral/.test(key)) return "boulder";
  if (/bush|shrub|fern|grass|meadow|flower|moss|herb|heather/.test(key)) return "shrub";
  if (/fence|post|lamp|pole|pillar|pier|beam|rail/.test(key)) return "post";
  return "tree";
}

function pcgAssetId(input: unknown, fallback: string): string {
  if (typeof input === "string" && input.trim().length > 0) return input.trim();
  if (input && typeof input === "object" && typeof (input as { id?: unknown }).id === "string") {
    const id = (input as { id: string }).id.trim();
    if (id.length > 0) return id;
  }
  return fallback;
}

function buildPcgGraphNodes(options: Partial<AuraPcgOptions>): readonly PcgNodeDefinition[] {
  const nodes: PcgNodeDefinition[] = [];
  const roadIds: string[] = [];
  const leafIds: string[] = [];

  const roads = options.roads ?? [];
  for (let i = 0; i < roads.length; i += 1) {
    const r = roads[i]!;
    const id = r.id?.trim() || `road_${i}`;
    roadIds.push(id);
    nodes.push({
      id,
      kind: "splineRoadCarve",
      points: r.points,
      halfWidth: r.halfWidth,
      ...(r.shoulderWidth !== undefined ? { shoulderWidth: r.shoulderWidth } : {}),
      ...(r.exclusionPadding !== undefined ? { exclusionPadding: r.exclusionPadding } : {}),
      ...(r.elevationMode !== undefined ? { elevationMode: r.elevationMode } : {}),
      ...(r.blockerKind !== undefined ? { blockerKind: r.blockerKind } : {}),
      ...(r.samplesPerSegment !== undefined ? { samplesPerSegment: r.samplesPerSegment } : {})
    });
  }

  const hasBiomes = (options.biomes?.length ?? 0) > 0;
  if (hasBiomes || roadIds.length > 0) {
    nodes.push({
      id: "heightfield",
      kind: "heightfieldSample",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {})
    });
  }

  if (hasBiomes) {
    const bands = options.biomes!.map((b) => ({
      id: b.id,
      ...(b.elevation ? { minElevation: b.elevation[0], maxElevation: b.elevation[1] } : {}),
      ...(b.slopeDeg ? { minSlopeDeg: b.slopeDeg[0], maxSlopeDeg: b.slopeDeg[1] } : {}),
      ...(b.moisture ? { minMoisture: b.moisture[0], maxMoisture: b.moisture[1] } : {}),
      ...(b.priority !== undefined ? { priority: b.priority } : {}),
      ...(b.exclusionRadius !== undefined ? { exclusionRadius: b.exclusionRadius } : {})
    }));
    nodes.push({ id: "biome_bands", kind: "biomeBands", inputs: ["heightfield"], bands });

    const scatterIds: string[] = [];
    for (let i = 0; i < options.biomes!.length; i += 1) {
      const b = options.biomes![i]!;
      const scatterId = `scatter_${i}`;
      nodes.push({
        id: scatterId,
        kind: "poissonScatter",
        inputs: ["biome_bands"],
        assetId: pcgAssetId(b.asset, b.id),
        biomeId: b.id,
        minDistance: b.minDistance,
        ...(b.density !== undefined ? { density: b.density } : {}),
        ...(b.maxPointsPerChunk !== undefined ? { maxPointsPerChunk: b.maxPointsPerChunk } : {}),
        ...(b.scaleRange !== undefined ? { scaleRange: b.scaleRange } : {}),
        ...(b.alignToNormal !== undefined ? { alignToNormal: b.alignToNormal } : {}),
        ...(b.sink !== undefined ? { sink: b.sink } : {}),
        seedOffset: i + 1
      });
      let currentId = scatterId;
      if (b.predicate || b.slopeDeg || b.moisture || b.elevation) {
        const filterId = `filter_${i}`;
        nodes.push({
          id: filterId,
          kind: "slopeMoistureFilter",
          inputs: [currentId],
          ...(b.slopeDeg ? { minSlopeDeg: b.slopeDeg[0], maxSlopeDeg: b.slopeDeg[1] } : {}),
          ...(b.moisture ? { minMoisture: b.moisture[0], maxMoisture: b.moisture[1] } : {}),
          ...(b.elevation ? { minElevation: b.elevation[0], maxElevation: b.elevation[1] } : {}),
          ...(b.predicate ? { predicate: b.predicate } : {}),
          ...(b.threshold !== undefined ? { threshold: b.threshold } : {})
        });
        currentId = filterId;
      }
      scatterIds.push(currentId);
    }

    let stageInputs = scatterIds;
    if (options.waterLevel !== undefined) {
      nodes.push({
        id: "water_exclude",
        kind: "waterExclude",
        inputs: stageInputs,
        waterLevel: options.waterLevel,
        ...(options.shoreMargin !== undefined ? { shoreMargin: options.shoreMargin } : {})
      });
      stageInputs = ["water_exclude"];
    }
    if (options.predicate) {
      nodes.push({
        id: "global_predicate",
        kind: "slopeMoistureFilter",
        inputs: stageInputs,
        predicate: options.predicate,
        ...(options.predicateThreshold !== undefined ? { threshold: options.predicateThreshold } : {})
      });
      stageInputs = ["global_predicate"];
    }
    leafIds.push(...stageInputs);
  }

  for (let i = 0; i < (options.pathScatters?.length ?? 0); i += 1) {
    const ps = options.pathScatters![i]!;
    const id = ps.id?.trim() || `path_scatter_${i}`;
    nodes.push({
      id,
      kind: "pointScatterOnPath",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {}),
      points: ps.points,
      spacing: ps.spacing,
      assetId: pcgAssetId(ps.asset, id),
      ...(ps.biomeId !== undefined ? { biomeId: ps.biomeId } : {}),
      ...(ps.lateralOffset !== undefined ? { lateralOffset: ps.lateralOffset } : {}),
      ...(ps.side !== undefined ? { side: ps.side } : {}),
      ...(ps.jitter !== undefined ? { jitter: ps.jitter } : {}),
      ...(ps.scaleRange !== undefined ? { scaleRange: ps.scaleRange } : {}),
      ...(ps.alignToPath !== undefined ? { alignToPath: ps.alignToPath } : {}),
      ...(ps.samplesPerSegment !== undefined ? { samplesPerSegment: ps.samplesPerSegment } : {})
    });
    leafIds.push(id);
  }

  for (let i = 0; i < (options.fences?.length ?? 0); i += 1) {
    const f = options.fences![i]!;
    const id = f.id?.trim() || `fence_${i}`;
    nodes.push({
      id,
      kind: "terrainFittedFence",
      ...(roadIds.length > 0 ? { inputs: roadIds } : {}),
      points: f.points,
      postSpacing: f.postSpacing,
      ...(f.structureKind !== undefined ? { structureKind: f.structureKind } : {}),
      ...(f.postHeight !== undefined ? { postHeight: f.postHeight } : {}),
      ...(f.railCount !== undefined ? { railCount: f.railCount } : {}),
      ...(f.railHeights !== undefined ? { railHeights: f.railHeights } : {}),
      ...(f.railWidth !== undefined ? { railWidth: f.railWidth } : {}),
      ...(f.railThickness !== undefined ? { railThickness: f.railThickness } : {}),
      ...(f.lateralOffset !== undefined ? { lateralOffset: f.lateralOffset } : {}),
      ...(f.side !== undefined ? { side: f.side } : {}),
      ...(f.deckElevation !== undefined ? { deckElevation: f.deckElevation } : {}),
      ...(f.postAsset !== undefined ? { postAssetId: pcgAssetId(f.postAsset, `${id}_post`) } : {}),
      ...(f.railAsset !== undefined ? { railAssetId: pcgAssetId(f.railAsset, `${id}_rail`) } : {}),
      ...(f.samplesPerSegment !== undefined ? { samplesPerSegment: f.samplesPerSegment } : {})
    });
    leafIds.push(id);
  }

  if (options.nodes && options.nodes.length > 0) {
    nodes.push(...options.nodes);
  } else if (leafIds.length > 0) {
    nodes.push({ id: "merge_chunks", kind: "mergeInstancedChunks", inputs: leafIds });
  } else {
    // Minimal `world.pcg({ bounds })` fallback: deterministic multi-prop biome scatter.
    nodes.push(
      { id: "default_boulders", kind: "poissonScatter", assetId: "boulder", biomeId: "rock", minDistance: 5.5, density: 0.04, scaleRange: [0.65, 1.35], seedOffset: 1 },
      { id: "default_shrubs", kind: "poissonScatter", assetId: "shrub", biomeId: "understory", minDistance: 4.0, density: 0.06, scaleRange: [0.7, 1.3], seedOffset: 2 },
      { id: "default_trees", kind: "poissonScatter", assetId: "pine_tree", biomeId: "forest", minDistance: 7.0, density: 0.03, scaleRange: [0.85, 1.35], seedOffset: 3 },
      { id: "merge_chunks", kind: "mergeInstancedChunks", inputs: ["default_boulders", "default_shrubs", "default_trees"] }
    );
  }

  return nodes;
}

function geometryForPcgArchetype(archetype: PcgArchetype): Geometry {
  switch (archetype) {
    case "boulder":
      return createBoulderGeometry();
    case "shrub":
      return createShrubClusterGeometry();
    case "post":
      return createUnitPostGeometry(0.16, 1.45, 0.16, false);
    case "rail":
      return createUnitPostGeometry(1, 1, 1, true);
    case "tree":
    default:
      return createBiomeTreeGeometry();
  }
}

function paletteForPcgArchetype(archetype: PcgArchetype): readonly Rgb3[] {
  switch (archetype) {
    case "boulder":
      return [[0.42, 0.43, 0.41], [0.36, 0.39, 0.34], [0.48, 0.46, 0.43]];
    case "shrub":
      return [[0.22, 0.46, 0.16], [0.28, 0.52, 0.18], [0.18, 0.38, 0.14]];
    case "post":
    case "rail":
      return [[0.44, 0.30, 0.18], [0.38, 0.26, 0.16], [0.50, 0.35, 0.21]];
    case "tree":
    default:
      return [[0.14, 0.36, 0.15], [0.18, 0.42, 0.16], [0.22, 0.38, 0.13]];
  }
}

function compilePcgNode(rawNode: { readonly kind: string }, out: { feature(f: `world.${string}`): void }): void {
  const node = rawNode as unknown as AuraPcgNode & { readonly options?: Partial<AuraPcgOptions> };
  const opts = node.options ?? {};
  const bounds: PcgBounds2D = opts.bounds ?? { minX: -24, minZ: -24, maxX: 24, maxZ: 24 };
  const nodes = buildPcgGraphNodes(opts);

  const graph = new PcgBiomeGraph({
    seed: opts.seed,
    bounds,
    chunkSize: opts.chunkSize,
    heightAt: opts.heightAt,
    moistureAt: opts.moistureAt,
    nodes,
    placementEdits: opts.placementEdits
  });

  if (opts.blockers) {
    const mask = graph.getExclusionMask();
    for (const blk of opts.blockers) {
      if (blk.shape.type === "box") {
        mask.registerBoxBlocker(blk.id, blk.kind, blk.shape.bounds, blk.shape.padding ?? 0);
      } else if (blk.shape.type === "circle") {
        mask.registerCircleBlocker(blk.id, blk.kind, blk.shape.x, blk.shape.z, blk.shape.radius);
      } else if (blk.shape.type === "spline") {
        mask.registerSplineBlocker(blk.id, blk.kind, blk.shape.points, blk.shape.halfWidth, blk.shape.padding ?? 0);
      }
    }
  }

  const cooked = graph.cook();
  const grouped = new Map<PcgArchetype, PcgScatteredPoint[]>();
  const MAX_TOTAL_INSTANCES = 512;
  let total = 0;

  for (const chunk of cooked.chunks.values()) {
    for (const pt of chunk.points) {
      if (total >= MAX_TOTAL_INSTANCES) break;
      const arch = classifyPcgArchetype(pt);
      let bucket = grouped.get(arch);
      if (!bucket) {
        bucket = [];
        grouped.set(arch, bucket);
      }
      if (bucket.length < 256) {
        bucket.push(pt);
        total += 1;
      }
    }
    if (total >= MAX_TOTAL_INSTANCES) break;
  }

  const baseLabel = nodeLabel(node);
  const batches: PcgArchetypeBatch[] = [];
  const rng = mulberry32((graph.seed >>> 0) ^ 0x50434731);

  for (const [archetype, points] of grouped) {
    if (points.length === 0) continue;
    const geometry = geometryForPcgArchetype(archetype);
    const material = new InstancedPBRMaterial({
      name: `${baseLabel}.${archetype}.mat`,
      baseColor: [1, 1, 1, 1],
      metallic: 0.03,
      roughness: archetype === "boulder" ? 0.88 : 0.76
    });
    const instanceTransforms = new Float32Array(points.length * 16);
    const instanceColors = new Float32Array(points.length * 4);
    const palette = paletteForPcgArchetype(archetype);

    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i]!;
      writeRowMajor3x4AsColMajor4x4(instanceTransforms, i * 16, pt.matrix, 0, 1);
      const col = palette[i % palette.length]!;
      const tint = 0.86 + rng() * 0.26;
      const c = i * 4;
      instanceColors[c] = clamp01(col[0] * tint);
      instanceColors[c + 1] = clamp01(col[1] * tint);
      instanceColors[c + 2] = clamp01(col[2] * tint);
      instanceColors[c + 3] = 1;
    }

    batches.push({
      archetype,
      geometry,
      material,
      instanceTransforms,
      instanceColors,
      label: `${baseLabel}.${archetype}`
    });
  }

  const record: PcgRecord = {
    batches,
    dispose() {
      for (const b of batches) {
        b.geometry.dispose();
        b.material.dispose();
      }
    }
  };
  pcgRecords.set(rawNode, record);
  out.feature("world.pcg");
}

function updatePcgNode(
  rawNode: { readonly kind: string },
  handle: AuraRuntimeNodeHandle | undefined,
  out: { addItems(items: readonly RenderItem[]): void }
): void {
  const record = pcgRecords.get(rawNode);
  if (!record || !isVisible(rawNode as { readonly visible?: boolean }, handle) || record.batches.length === 0) return;
  const modelMatrix = resolveNodeWorldMatrix(rawNode as never, handle);
  const draw = drawStateOf(rawNode as never);
  const items: RenderItem[] = record.batches.map((b) => ({
    geometry: b.geometry,
    material: b.material as RenderMaterial,
    ...draw,
    modelMatrix,
    instanceTransforms: b.instanceTransforms,
    instanceColors: b.instanceColors,
    castShadow: true,
    receiveShadow: true,
    frustumCulled: false,
    label: b.label
  }));
  out.addItems(items);
}

function disposePcgNode(rawNode: object): void {
  const record = pcgRecords.get(rawNode);
  if (record) {
    record.dispose();
    pcgRecords.delete(rawNode);
  }
}

export const pcgBiomeGraphHandler: NodeHandler<{ readonly kind: "pcg-biome-graph" }> = {
  kind: "pcg-biome-graph",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    compilePcgNode(rawNode, out);
  },
  update(rawNode, handle, _ctx, out) {
    updatePcgNode(rawNode, handle, out);
  },
  dispose(rawNode) {
    disposePcgNode(rawNode);
  }
};

export const pcgAliasHandler: NodeHandler<{ readonly kind: "pcg" }> = {
  kind: "pcg",
  owner: V64_OWNER,
  compile(rawNode, _ctx, out) {
    compilePcgNode(rawNode, out);
  },
  update(rawNode, handle, _ctx, out) {
    updatePcgNode(rawNode, handle, out);
  },
  dispose(rawNode) {
    disposePcgNode(rawNode);
  }
};

/* -------------------------------------------------------------------------- */
/* Unified Table Export for `compiler/handlers.ts`                            */
/* -------------------------------------------------------------------------- */

export const v64WorldNodeHandlers = {
  "living-flock": livingFlockHandler,
  "living-fireflies": livingFirefliesHandler,
  "living-leaves": livingLeavesHandler,
  "living-understory": livingUnderstoryHandler,
  "living-crowd": livingCrowdHandler,
  flowerMeadow: flowerMeadowHandler,
  "neon-sign": neonSignHandler,
  branchingLightning: branchingLightningHandler,
  snowCover: snowCoverHandler,
  aeolianSurface: aeolianSurfaceHandler,
  "pcg-biome-graph": pcgBiomeGraphHandler,
  pcg: pcgAliasHandler
} as const;

export function registerV64WorldNodeHandlers(): void {
  for (const kind of V64_WORLD_NODE_KINDS) {
    if (!nodeHandlerFor(kind)) {
      registerNodeHandler(v64WorldNodeHandlers[kind] as NodeHandler<{ readonly kind: typeof kind }>);
    }
  }
}

registerV64WorldNodeHandlers();
