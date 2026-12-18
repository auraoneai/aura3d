/**
 * Aura3D 6.4.2 (WP-20) — Pure-Code Editable Articulated Procedural Rigs &
 * Beveled Hard-Surface Geometry Forge (`rod`, `ring`, `vane`, `beveledPlate`, `collar`, `orb`).
 *
 * Every forge primitive emits chamfered / rolled-edge indexed meshes with continuous smooth
 * vertex normals so metallic and painted edges catch crisp specular rim glints.
 * Deterministic LRU geometry caching prevents redundant tessellation across instances.
 */

import { defineAuraCustomGeometry } from "../../RootGeometry.js";
import { group } from "../groups.js";
import { primitive } from "../primitives.js";
import type { AuraColor, AuraGroupNode, AuraMaterialSpec, AuraPrimitiveNode, AuraVec3 } from "../types.js";

export type ForgePrimitiveKind = "rod" | "ring" | "vane" | "beveledPlate" | "collar" | "orb";

export type ArticulatedPrefabArchetype =
  | "sedan"
  | "truck"
  | "ship"
  | "bridge"
  | "building"
  | "aircraft"
  | "mecha";

export const ARTICULATED_PREFAB_ARCHETYPES: readonly ArticulatedPrefabArchetype[] = Object.freeze([
  "sedan",
  "truck",
  "ship",
  "bridge",
  "building",
  "aircraft",
  "mecha"
]);

export interface ForgeMeshGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly bounds: { readonly min: AuraVec3; readonly max: AuraVec3 };
  readonly cacheKey: string;
}

export interface ForgeCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly size: number;
  readonly maxEntries: number;
}

export interface RodOptions {
  readonly radius: number;
  readonly length: number;
  readonly bevel?: number;
  readonly radialSegments?: number;
  readonly capSegments?: number;
}

export interface RingOptions {
  readonly majorRadius: number;
  readonly minorRadius: number;
  readonly bevel?: number;
  readonly radialSegments?: number;
  readonly tubularSegments?: number;
}

export interface VaneOptions {
  readonly length: number;
  readonly width: number;
  readonly thickness: number;
  readonly taper?: number;
  readonly bevel?: number;
}

export interface BeveledPlateOptions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly bevel?: number;
  readonly bevelSegments?: number;
}

export interface CollarOptions {
  readonly innerRadius: number;
  readonly outerRadius: number;
  readonly height: number;
  readonly bevel?: number;
  readonly radialSegments?: number;
}

export interface OrbOptions {
  readonly radius: number;
  readonly widthSegments?: number;
  readonly heightSegments?: number;
  readonly flattenY?: number;
}

export interface AuraArticulatedPartOverride {
  readonly scale?: AuraVec3;
  readonly offset?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly color?: AuraColor;
  readonly material?: AuraMaterialSpec;
}

export interface AuraArticulatedPrefabOptions {
  readonly archetype: ArticulatedPrefabArchetype;
  /** Physical dimensions `[width, height, length]` in meters. */
  readonly dimensions?: readonly [number, number, number];
  readonly seed?: number;
  readonly style?: string;
  readonly name?: string;
  readonly parts?: Readonly<Record<string, AuraArticulatedPartOverride>>;
}

export interface ArticulatedJoint {
  readonly name: string;
  readonly parent: string | null;
  readonly pivot: AuraVec3;
  readonly axis: AuraVec3;
  readonly limitsRad: readonly [number, number];
  readonly angleRad: number;
}

export interface ArticulatedPart {
  readonly name: string;
  readonly parentJoint: string;
  readonly forgeKind: ForgePrimitiveKind;
  readonly geometry: ForgeMeshGeometry;
  readonly position: AuraVec3;
  readonly rotation: AuraVec3;
  readonly scale: AuraVec3;
  readonly color: string;
  readonly material?: AuraMaterialSpec;
}

export interface ArticulatedPrefabRig {
  readonly name: string;
  readonly archetype: ArticulatedPrefabArchetype;
  readonly seed: number;
  readonly style: string;
  readonly dimensions: readonly [number, number, number];
  readonly joints: Readonly<Record<string, ArticulatedJoint>>;
  readonly parts: Readonly<Record<string, ArticulatedPart>>;
  readonly jointNames: readonly string[];
  readonly partNames: readonly string[];
  readonly totalVertices: number;
  readonly totalTriangles: number;
  setJointAngle(jointName: string, angleRad: number): number;
  toSceneGroup(): AuraGroupNode;
}

function assertPositive(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number > 0 (got ${String(value)}).`);
  }
}

function assertNonNegative(value: number, name: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0 (got ${String(value)}).`);
  }
}

function assertIntRange(value: number, name: string, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}] (got ${String(value)}).`);
  }
}

function q(n: number): string {
  return Number(n.toFixed(4)).toString();
}

function computeBounds(positions: Float32Array): { readonly min: AuraVec3; readonly max: AuraVec3 } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function buildLatheProfileMesh(
  profile: readonly { readonly r: number; readonly y: number; readonly nr: number; readonly ny: number; readonly v: number }[],
  radialSegments: number,
  cacheKey: string
): ForgeMeshGeometry {
  const ringVerts = radialSegments + 1;
  const profileCount = profile.length;
  const vertexCount = profileCount * ringVerts;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  for (let p = 0; p < profileCount; p++) {
    const pt = profile[p]!;
    const nLen = Math.hypot(pt.nr, pt.ny) || 1;
    const nr = pt.nr / nLen;
    const ny = pt.ny / nLen;
    for (let s = 0; s <= radialSegments; s++) {
      const u = s / radialSegments;
      const theta = u * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const idx = p * ringVerts + s;
      const i3 = idx * 3;
      const i2 = idx * 2;
      positions[i3] = pt.r * cos;
      positions[i3 + 1] = pt.y;
      positions[i3 + 2] = pt.r * sin;
      normals[i3] = nr * cos;
      normals[i3 + 1] = ny;
      normals[i3 + 2] = nr * sin;
      uvs[i2] = u;
      uvs[i2 + 1] = pt.v;
    }
  }

  const indices: number[] = [];
  for (let p = 0; p < profileCount - 1; p++) {
    for (let s = 0; s < radialSegments; s++) {
      const a = p * ringVerts + s;
      const b = a + 1;
      const c = (p + 1) * ringVerts + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const indexArr = new Uint32Array(indices);
  return {
    positions,
    normals,
    uvs,
    indices: indexArr,
    vertexCount,
    triangleCount: indexArr.length / 3,
    bounds: computeBounds(positions),
    cacheKey
  };
}

function finalizeIndexedSmoothMesh(
  positions: number[],
  uvs: number[],
  indices: number[],
  cacheKey: string,
  explicitNormals?: number[]
): ForgeMeshGeometry {
  const posArr = new Float32Array(positions);
  const uvArr = new Float32Array(uvs);
  const idxArr = new Uint32Array(indices);
  const normArr = explicitNormals ? new Float32Array(explicitNormals) : new Float32Array(posArr.length);

  if (!explicitNormals) {
    for (let i = 0; i + 2 < idxArr.length; i += 3) {
      const a = idxArr[i]! * 3;
      const b = idxArr[i + 1]! * 3;
      const c = idxArr[i + 2]! * 3;
      const abx = posArr[b]! - posArr[a]!;
      const aby = posArr[b + 1]! - posArr[a + 1]!;
      const abz = posArr[b + 2]! - posArr[a + 2]!;
      const acx = posArr[c]! - posArr[a]!;
      const acy = posArr[c + 1]! - posArr[a + 1]!;
      const acz = posArr[c + 2]! - posArr[a + 2]!;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      normArr[a]! += nx;
      normArr[a + 1]! += ny;
      normArr[a + 2]! += nz;
      normArr[b]! += nx;
      normArr[b + 1]! += ny;
      normArr[b + 2]! += nz;
      normArr[c]! += nx;
      normArr[c + 1]! += ny;
      normArr[c + 2]! += nz;
    }
  }
  for (let i = 0; i < normArr.length; i += 3) {
    const len = Math.hypot(normArr[i]!, normArr[i + 1]!, normArr[i + 2]!);
    if (len > 1e-8) {
      const inv = 1 / len;
      normArr[i]! *= inv;
      normArr[i + 1]! *= inv;
      normArr[i + 2]! *= inv;
    } else {
      normArr[i] = 0;
      normArr[i + 1] = 1;
      normArr[i + 2] = 0;
    }
  }

  return {
    positions: posArr,
    normals: normArr,
    uvs: uvArr,
    indices: idxArr,
    vertexCount: posArr.length / 3,
    triangleCount: idxArr.length / 3,
    bounds: computeBounds(posArr),
    cacheKey
  };
}

/**
 * Beveled hard-surface geometry forge with deterministic LRU caching.
 * Emits rolled/chamfered indexed meshes (`rod`, `ring`, `vane`, `beveledPlate`, `collar`, `orb`)
 * that catch continuous specular rim highlights.
 */
export class BeveledGeometryForge {
  private readonly cache = new Map<string, ForgeMeshGeometry>();
  private readonly maxEntries: number;
  private hits = 0;
  private misses = 0;

  constructor(maxEntries = 256) {
    assertIntRange(maxEntries, "maxEntries", 8, 8192);
    this.maxEntries = maxEntries;
  }

  get cacheStats(): ForgeCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      size: this.cache.size,
      maxEntries: this.maxEntries
    };
  }

  clearCache(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
  }

  private getOrBuild(key: string, builder: () => ForgeMeshGeometry): ForgeMeshGeometry {
    const cached = this.cache.get(key);
    if (cached) {
      this.hits++;
      // Refresh LRU recency.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    this.misses++;
    const built = builder();
    if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, built);
    return built;
  }

  /** Lathe-profiled cylindrical rod with quarter-arc rolled bevel caps. */
  rod(options: RodOptions): ForgeMeshGeometry {
    assertPositive(options.radius, "rod.radius");
    assertPositive(options.length, "rod.length");
    const radialSegments = options.radialSegments ?? 16;
    const capSegments = options.capSegments ?? 3;
    assertIntRange(radialSegments, "rod.radialSegments", 6, 128);
    assertIntRange(capSegments, "rod.capSegments", 1, 16);
    const maxBevel = Math.min(options.radius * 0.45, options.length * 0.45);
    const bevel = Math.min(maxBevel, options.bevel ?? Math.min(options.radius * 0.18, options.length * 0.12));
    assertNonNegative(bevel, "rod.bevel");

    const key = `rod:${q(options.radius)}:${q(options.length)}:${q(bevel)}:${radialSegments}:${capSegments}`;
    return this.getOrBuild(key, () => {
      const halfL = options.length * 0.5;
      const innerR = Math.max(1e-4, options.radius - bevel);
      const profile: Array<{ r: number; y: number; nr: number; ny: number; v: number }> = [];

      profile.push({ r: 0, y: -halfL, nr: 0, ny: -1, v: 0 });
      for (let i = 0; i <= capSegments; i++) {
        const a = (i / capSegments) * (Math.PI * 0.5);
        const r = innerR + Math.sin(a) * bevel;
        const y = -halfL + bevel - Math.cos(a) * bevel;
        profile.push({ r, y, nr: Math.sin(a), ny: -Math.cos(a), v: 0.1 * (i / capSegments) });
      }
      for (let i = 0; i <= capSegments; i++) {
        const a = (i / capSegments) * (Math.PI * 0.5);
        const r = innerR + Math.cos(a) * bevel;
        const y = halfL - bevel + Math.sin(a) * bevel;
        profile.push({ r, y, nr: Math.cos(a), ny: Math.sin(a), v: 0.9 + 0.1 * (i / capSegments) });
      }
      profile.push({ r: 0, y: halfL, nr: 0, ny: 1, v: 1 });

      return buildLatheProfileMesh(profile, radialSegments, key);
    });
  }

  /** Beveled hard-surface ring/torus catching rolled specular edge glints. */
  ring(options: RingOptions): ForgeMeshGeometry {
    assertPositive(options.majorRadius, "ring.majorRadius");
    assertPositive(options.minorRadius, "ring.minorRadius");
    const radialSegments = options.radialSegments ?? 12;
    const tubularSegments = options.tubularSegments ?? 24;
    assertIntRange(radialSegments, "ring.radialSegments", 4, 64);
    assertIntRange(tubularSegments, "ring.tubularSegments", 6, 128);
    const bevel = Math.min(0.45, Math.max(0.05, options.bevel ?? 0.22));

    const key = `ring:${q(options.majorRadius)}:${q(options.minorRadius)}:${q(bevel)}:${radialSegments}:${tubularSegments}`;
    return this.getOrBuild(key, () => {
      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      // Superellipse exponent shaped by bevel: chamfered hard-surface octagonal ring cross-section.
      const exp = 0.65 + bevel * 0.65;

      for (let j = 0; j <= radialSegments; j++) {
        const v = j / radialSegments;
        const phi = v * Math.PI * 2;
        const cPhi = Math.cos(phi);
        const sPhi = Math.sin(phi);
        const scPhi = Math.sign(cPhi) * Math.pow(Math.abs(cPhi), exp);
        const ssPhi = Math.sign(sPhi) * Math.pow(Math.abs(sPhi), exp);
        const nLen = Math.hypot(cPhi, sPhi) || 1;
        const nr = cPhi / nLen;
        const ny = sPhi / nLen;

        for (let i = 0; i <= tubularSegments; i++) {
          const u = i / tubularSegments;
          const theta = u * Math.PI * 2;
          const cT = Math.cos(theta);
          const sT = Math.sin(theta);
          const rad = options.majorRadius + options.minorRadius * scPhi;
          positions.push(rad * cT, options.minorRadius * ssPhi, rad * sT);
          normals.push(nr * cT, ny, nr * sT);
          uvs.push(u, v);
        }
      }

      const row = tubularSegments + 1;
      for (let j = 0; j < radialSegments; j++) {
        for (let i = 0; i < tubularSegments; i++) {
          const a = j * row + i;
          const b = a + 1;
          const c = (j + 1) * row + i;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }

      return finalizeIndexedSmoothMesh(positions, uvs, indices, key, normals);
    });
  }

  /** Tapered chamfered airfoil / stabilizer vane blade. */
  vane(options: VaneOptions): ForgeMeshGeometry {
    assertPositive(options.length, "vane.length");
    assertPositive(options.width, "vane.width");
    assertPositive(options.thickness, "vane.thickness");
    const taper = options.taper ?? 0.55;
    if (!Number.isFinite(taper) || taper <= 0.05 || taper > 1.5) {
      throw new RangeError(`vane.taper must be in (0.05, 1.5] (got ${taper}).`);
    }
    const bevel = Math.min(options.thickness * 0.4, options.bevel ?? options.thickness * 0.25);
    assertNonNegative(bevel, "vane.bevel");

    const key = `vane:${q(options.length)}:${q(options.width)}:${q(options.thickness)}:${q(taper)}:${q(bevel)}`;
    return this.getOrBuild(key, () => {
      const spanSegs = 4;
      const chordSegs = 10;
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      // Closed airfoil loop around each spanwise station.
      for (let s = 0; s <= spanSegs; s++) {
        const v = s / spanSegs;
        const x = (v - 0.5) * options.length;
        const scale = 1 - (1 - taper) * v;
        const chord = options.width * scale;
        const halfT = Math.max(bevel * 0.5, options.thickness * 0.5 * scale);

        for (let c = 0; c <= chordSegs; c++) {
          const u = c / chordSegs;
          const theta = u * Math.PI * 2;
          // Streamlined diamond-bevel airfoil cross-section.
          const z = Math.cos(theta) * (chord * 0.5);
          const env = Math.pow(Math.abs(Math.sin(theta)), 0.75);
          const y = Math.sign(Math.sin(theta)) * halfT * env;
          positions.push(x, y, z);
          uvs.push(u, v);
        }
      }

      const ring = chordSegs + 1;
      for (let s = 0; s < spanSegs; s++) {
        for (let c = 0; c < chordSegs; c++) {
          const a = s * ring + c;
          const b = a + 1;
          const d = (s + 1) * ring + c;
          const e = d + 1;
          indices.push(a, d, b, b, d, e);
        }
      }

      // Root & tip end caps.
      const rootCenter = positions.length / 3;
      positions.push(-options.length * 0.5, 0, 0);
      uvs.push(0.5, 0);
      for (let c = 0; c < chordSegs; c++) {
        indices.push(rootCenter, c + 1, c);
      }

      const tipCenter = positions.length / 3;
      positions.push(options.length * 0.5, 0, 0);
      uvs.push(0.5, 1);
      const tipStart = spanSegs * ring;
      for (let c = 0; c < chordSegs; c++) {
        indices.push(tipCenter, tipStart + c, tipStart + c + 1);
      }

      return finalizeIndexedSmoothMesh(positions, uvs, indices, key);
    });
  }

  /**
   * Chamfered / rolled-edge hard-surface box plate (`beveledPlate`) built via rounded cube-sphere
   * projection onto a shrunk inner box + bevel radius so all 12 edges & 8 corners roll continuously.
   */
  beveledPlate(options: BeveledPlateOptions): ForgeMeshGeometry {
    assertPositive(options.width, "beveledPlate.width");
    assertPositive(options.height, "beveledPlate.height");
    assertPositive(options.depth, "beveledPlate.depth");
    const minDim = Math.min(options.width, options.height, options.depth);
    const bevel = Math.min(minDim * 0.42, options.bevel ?? minDim * 0.14);
    assertNonNegative(bevel, "beveledPlate.bevel");
    const segs = options.bevelSegments ?? 2;
    assertIntRange(segs, "beveledPlate.bevelSegments", 1, 8);

    const key = `plate:${q(options.width)}:${q(options.height)}:${q(options.depth)}:${q(bevel)}:${segs}`;
    return this.getOrBuild(key, () => {
      const n = segs * 2 + 1; // grid subdivisions per cube face
      const hx = options.width * 0.5 - bevel;
      const hy = options.height * 0.5 - bevel;
      const hz = options.depth * 0.5 - bevel;

      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      const faces: ReadonlyArray<{
        readonly uAxis: AuraVec3;
        readonly vAxis: AuraVec3;
        readonly nAxis: AuraVec3;
      }> = [
        { uAxis: [0, 0, -1], vAxis: [0, 1, 0], nAxis: [1, 0, 0] },
        { uAxis: [0, 0, 1], vAxis: [0, 1, 0], nAxis: [-1, 0, 0] },
        { uAxis: [1, 0, 0], vAxis: [0, 0, -1], nAxis: [0, 1, 0] },
        { uAxis: [1, 0, 0], vAxis: [0, 0, 1], nAxis: [0, -1, 0] },
        { uAxis: [1, 0, 0], vAxis: [0, 1, 0], nAxis: [0, 0, 1] },
        { uAxis: [-1, 0, 0], vAxis: [0, 1, 0], nAxis: [0, 0, -1] }
      ];

      for (const face of faces) {
        const baseVertex = positions.length / 3;
        for (let iy = 0; iy <= n; iy++) {
          const v = iy / n;
          const sv = v * 2 - 1;
          for (let ix = 0; ix <= n; ix++) {
            const u = ix / n;
            const su = u * 2 - 1;
            const dx = face.nAxis[0] + face.uAxis[0] * su + face.vAxis[0] * sv;
            const dy = face.nAxis[1] + face.uAxis[1] * su + face.vAxis[1] * sv;
            const dz = face.nAxis[2] + face.uAxis[2] * su + face.vAxis[2] * sv;
            const len = Math.hypot(dx, dy, dz) || 1;
            const nx = dx / len;
            const ny = dy / len;
            const nz = dz / len;

            const px = Math.sign(dx) * hx * Math.min(1, Math.abs(dx) * 1.15) + nx * bevel;
            const py = Math.sign(dy) * hy * Math.min(1, Math.abs(dy) * 1.15) + ny * bevel;
            const pz = Math.sign(dz) * hz * Math.min(1, Math.abs(dz) * 1.15) + nz * bevel;

            // Clamp to exact outer extents while preserving rounded bevel shoulders.
            const cx = Math.max(-options.width * 0.5, Math.min(options.width * 0.5, px));
            const cy = Math.max(-options.height * 0.5, Math.min(options.height * 0.5, py));
            const cz = Math.max(-options.depth * 0.5, Math.min(options.depth * 0.5, pz));

            positions.push(cx, cy, cz);
            normals.push(nx, ny, nz);
            uvs.push(u, v);
          }
        }
        const stride = n + 1;
        for (let iy = 0; iy < n; iy++) {
          for (let ix = 0; ix < n; ix++) {
            const a = baseVertex + iy * stride + ix;
            const b = a + 1;
            const c = a + stride;
            const d = c + 1;
            indices.push(a, b, d, a, d, c);
          }
        }
      }

      return finalizeIndexedSmoothMesh(positions, uvs, indices, key, normals);
    });
  }

  /** Machined mechanical flange/bearing collar with inner & outer chamfered lips. */
  collar(options: CollarOptions): ForgeMeshGeometry {
    assertPositive(options.innerRadius, "collar.innerRadius");
    assertPositive(options.outerRadius, "collar.outerRadius");
    if (options.outerRadius <= options.innerRadius) {
      throw new RangeError(
        `collar.outerRadius (${options.outerRadius}) must exceed innerRadius (${options.innerRadius}).`
      );
    }
    assertPositive(options.height, "collar.height");
    const radialSegments = options.radialSegments ?? 20;
    assertIntRange(radialSegments, "collar.radialSegments", 6, 128);
    const wall = options.outerRadius - options.innerRadius;
    const bevel = Math.min(wall * 0.35, options.height * 0.35, options.bevel ?? Math.min(wall, options.height) * 0.18);
    assertNonNegative(bevel, "collar.bevel");

    const key = `collar:${q(options.innerRadius)}:${q(options.outerRadius)}:${q(options.height)}:${q(bevel)}:${radialSegments}`;
    return this.getOrBuild(key, () => {
      const h = options.height * 0.5;
      const ri = options.innerRadius;
      const ro = options.outerRadius;
      const diag = Math.SQRT1_2;
      const profile = [
        { r: ri, y: -h + bevel, nr: -1, ny: 0, v: 0.0 },
        { r: ri + bevel, y: -h, nr: -diag, ny: -diag, v: 0.12 },
        { r: ro - bevel, y: -h, nr: diag, ny: -diag, v: 0.25 },
        { r: ro, y: -h + bevel, nr: 1, ny: 0, v: 0.35 },
        { r: ro, y: h - bevel, nr: 1, ny: 0, v: 0.65 },
        { r: ro - bevel, y: h, nr: diag, ny: diag, v: 0.75 },
        { r: ri + bevel, y: h, nr: -diag, ny: diag, v: 0.88 },
        { r: ri, y: h - bevel, nr: -1, ny: 0, v: 0.95 },
        { r: ri, y: -h + bevel, nr: -1, ny: 0, v: 1.0 }
      ];
      return buildLatheProfileMesh(profile, radialSegments, key);
    });
  }

  /** Smooth dome / sensor orb / radome primitive. */
  orb(options: OrbOptions): ForgeMeshGeometry {
    assertPositive(options.radius, "orb.radius");
    const wSegs = options.widthSegments ?? 18;
    const hSegs = options.heightSegments ?? 12;
    const flattenY = options.flattenY ?? 1.0;
    assertIntRange(wSegs, "orb.widthSegments", 6, 96);
    assertIntRange(hSegs, "orb.heightSegments", 4, 64);
    assertPositive(flattenY, "orb.flattenY");

    const key = `orb:${q(options.radius)}:${wSegs}:${hSegs}:${q(flattenY)}`;
    return this.getOrBuild(key, () => {
      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      for (let iy = 0; iy <= hSegs; iy++) {
        const v = iy / hSegs;
        const phi = v * Math.PI;
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        for (let ix = 0; ix <= wSegs; ix++) {
          const u = ix / wSegs;
          const theta = u * Math.PI * 2;
          const nx = sinP * Math.cos(theta);
          const ny = cosP;
          const nz = sinP * Math.sin(theta);
          positions.push(nx * options.radius, ny * options.radius * flattenY, nz * options.radius);
          const nLen = Math.hypot(nx, ny / flattenY, nz) || 1;
          normals.push(nx / nLen, (ny / flattenY) / nLen, nz / nLen);
          uvs.push(u, v);
        }
      }

      const row = wSegs + 1;
      for (let iy = 0; iy < hSegs; iy++) {
        for (let ix = 0; ix < wSegs; ix++) {
          const a = iy * row + ix;
          const b = a + 1;
          const c = (iy + 1) * row + ix;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }

      return finalizeIndexedSmoothMesh(positions, uvs, indices, key, normals);
    });
  }
}

const DEFAULT_FORGE = new BeveledGeometryForge(256);

export function getDefaultBeveledForge(): BeveledGeometryForge {
  return DEFAULT_FORGE;
}

/* ========================================================================= */
/* Articulated Procedural Rigs (All 7 Archetypes)                            */
/* ========================================================================= */

const DEFAULT_DIMENSIONS: Readonly<Record<ArticulatedPrefabArchetype, readonly [number, number, number]>> = {
  sedan: [1.88, 1.42, 4.55],
  truck: [2.45, 3.1, 7.6],
  ship: [6.4, 5.2, 22.0],
  bridge: [8.5, 9.0, 28.0],
  building: [12.0, 24.0, 12.0],
  aircraft: [14.0, 3.8, 13.5],
  mecha: [3.2, 6.4, 2.6]
};

interface BlueprintPartSpec {
  readonly name: string;
  readonly parentJoint: string;
  readonly forgeKind: ForgePrimitiveKind;
  readonly geometry: ForgeMeshGeometry;
  readonly position: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly color: string;
}

function buildArchetypeBlueprint(
  archetype: ArticulatedPrefabArchetype,
  dims: readonly [number, number, number],
  forge: BeveledGeometryForge
): { joints: ArticulatedJoint[]; parts: BlueprintPartSpec[] } {
  const [w, h, l] = dims;

  if (archetype === "sedan") {
    const wheelR = Math.max(0.24, h * 0.24);
    const wheelW = Math.max(0.16, w * 0.12);
    const axleY = wheelR;
    const frontZ = l * 0.31;
    const rearZ = -l * 0.31;
    const trackX = w * 0.44;
    const wheelGeom = forge.collar({ innerRadius: wheelR * 0.48, outerRadius: wheelR, height: wheelW });
    const rimGeom = forge.ring({ majorRadius: wheelR * 0.62, minorRadius: wheelR * 0.08 });

    return {
      joints: [
        { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
        { name: "steer_fl", parent: "root", pivot: [-trackX, axleY, frontZ], axis: [0, 1, 0], limitsRad: [-0.6, 0.6], angleRad: 0 },
        { name: "steer_fr", parent: "root", pivot: [trackX, axleY, frontZ], axis: [0, 1, 0], limitsRad: [-0.6, 0.6], angleRad: 0 },
        { name: "wheel_rl_spin", parent: "root", pivot: [-trackX, axleY, rearZ], axis: [1, 0, 0], limitsRad: [-Math.PI * 100, Math.PI * 100], angleRad: 0 },
        { name: "wheel_rr_spin", parent: "root", pivot: [trackX, axleY, rearZ], axis: [1, 0, 0], limitsRad: [-Math.PI * 100, Math.PI * 100], angleRad: 0 },
        { name: "hood_hinge", parent: "root", pivot: [0, h * 0.56, l * 0.12], axis: [1, 0, 0], limitsRad: [0, 0.95], angleRad: 0 },
        { name: "trunk_hinge", parent: "root", pivot: [0, h * 0.58, -l * 0.24], axis: [1, 0, 0], limitsRad: [-1.05, 0], angleRad: 0 }
      ],
      parts: [
        { name: "chassis", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.94, height: h * 0.36, depth: l * 0.96, bevel: 0.09 }), position: [0, axleY + h * 0.2, 0], color: "#c93b2b" },
        { name: "cabin", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.78, height: h * 0.34, depth: l * 0.46, bevel: 0.11 }), position: [0, axleY + h * 0.54, -l * 0.03], color: "#1e293b" },
        { name: "hood", parentJoint: "hood_hinge", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.82, height: h * 0.08, depth: l * 0.32, bevel: 0.04 }), position: [0, h * 0.56, l * 0.28], color: "#d64535" },
        { name: "spoiler", parentJoint: "trunk_hinge", forgeKind: "vane", geometry: forge.vane({ length: w * 0.84, width: l * 0.08, thickness: 0.045, taper: 0.9 }), position: [0, axleY + h * 0.46, -l * 0.44], color: "#111827" },
        { name: "wheel_fl", parentJoint: "steer_fl", forgeKind: "collar", geometry: wheelGeom, position: [-trackX, axleY, frontZ], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "wheel_fr", parentJoint: "steer_fr", forgeKind: "collar", geometry: wheelGeom, position: [trackX, axleY, frontZ], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "wheel_rl", parentJoint: "wheel_rl_spin", forgeKind: "collar", geometry: wheelGeom, position: [-trackX, axleY, rearZ], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "wheel_rr", parentJoint: "wheel_rr_spin", forgeKind: "collar", geometry: wheelGeom, position: [trackX, axleY, rearZ], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "rim_fl", parentJoint: "steer_fl", forgeKind: "ring", geometry: rimGeom, position: [-trackX - wheelW * 0.35, axleY, frontZ], rotation: [0, 0, Math.PI * 0.5], color: "#cbd5e1" },
        { name: "headlight_l", parentJoint: "root", forgeKind: "orb", geometry: forge.orb({ radius: 0.11, flattenY: 0.6 }), position: [-w * 0.33, axleY + h * 0.24, l * 0.46], color: "#f8fafc" },
        { name: "headlight_r", parentJoint: "root", forgeKind: "orb", geometry: forge.orb({ radius: 0.11, flattenY: 0.6 }), position: [w * 0.33, axleY + h * 0.24, l * 0.46], color: "#f8fafc" }
      ]
    };
  }

  if (archetype === "truck") {
    const wheelR = Math.max(0.42, h * 0.18);
    const wheelW = Math.max(0.28, w * 0.14);
    const trackX = w * 0.44;
    const wheelGeom = forge.collar({ innerRadius: wheelR * 0.45, outerRadius: wheelR, height: wheelW });

    return {
      joints: [
        { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
        { name: "steer_fl", parent: "root", pivot: [-trackX, wheelR, l * 0.34], axis: [0, 1, 0], limitsRad: [-0.55, 0.55], angleRad: 0 },
        { name: "steer_fr", parent: "root", pivot: [trackX, wheelR, l * 0.34], axis: [0, 1, 0], limitsRad: [-0.55, 0.55], angleRad: 0 },
        { name: "tailgate_hinge", parent: "root", pivot: [0, wheelR + h * 0.2, -l * 0.48], axis: [1, 0, 0], limitsRad: [0, 1.57], angleRad: 0 },
        { name: "cab_door_l", parent: "root", pivot: [-w * 0.46, wheelR + h * 0.42, l * 0.38], axis: [0, 1, 0], limitsRad: [0, 1.25], angleRad: 0 }
      ],
      parts: [
        { name: "chassis_rail", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.86, height: h * 0.16, depth: l * 0.96, bevel: 0.08 }), position: [0, wheelR + h * 0.12, 0], color: "#334155" },
        { name: "cab", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.92, height: h * 0.56, depth: l * 0.3, bevel: 0.12 }), position: [0, wheelR + h * 0.46, l * 0.3], color: "#d97706" },
        { name: "cargo_box", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.96, height: h * 0.64, depth: l * 0.62, bevel: 0.09 }), position: [0, wheelR + h * 0.52, -l * 0.17], color: "#e2e8f0" },
        { name: "exhaust_stack", parentJoint: "root", forgeKind: "rod", geometry: forge.rod({ radius: 0.08, length: h * 0.68 }), position: [-w * 0.46, wheelR + h * 0.56, l * 0.14], color: "#94a3b8" },
        { name: "wheel_fl", parentJoint: "steer_fl", forgeKind: "collar", geometry: wheelGeom, position: [-trackX, wheelR, l * 0.34], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "wheel_fr", parentJoint: "steer_fr", forgeKind: "collar", geometry: wheelGeom, position: [trackX, wheelR, l * 0.34], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "wheel_rl", parentJoint: "root", forgeKind: "collar", geometry: wheelGeom, position: [-trackX, wheelR, -l * 0.28], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" },
        { name: "wheel_rr", parentJoint: "root", forgeKind: "collar", geometry: wheelGeom, position: [trackX, wheelR, -l * 0.28], rotation: [0, 0, Math.PI * 0.5], color: "#18181b" }
      ]
    };
  }

  if (archetype === "ship") {
    return {
      joints: [
        { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
        { name: "rudder_yaw", parent: "root", pivot: [0, -h * 0.15, -l * 0.46], axis: [0, 1, 0], limitsRad: [-0.65, 0.65], angleRad: 0 },
        { name: "radar_spin", parent: "root", pivot: [0, h * 0.92, -l * 0.08], axis: [0, 1, 0], limitsRad: [-Math.PI * 100, Math.PI * 100], angleRad: 0 },
        { name: "propeller_spin", parent: "root", pivot: [0, -h * 0.18, -l * 0.42], axis: [0, 0, 1], limitsRad: [-Math.PI * 100, Math.PI * 100], angleRad: 0 }
      ],
      parts: [
        { name: "hull", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.92, height: h * 0.42, depth: l * 0.96, bevel: Math.min(w, h) * 0.14 }), position: [0, h * 0.16, 0], color: "#1e3a5f" },
        { name: "deck", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.88, height: h * 0.08, depth: l * 0.9, bevel: 0.08 }), position: [0, h * 0.39, 0], color: "#64748b" },
        { name: "bridge_house", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.64, height: h * 0.38, depth: l * 0.24, bevel: 0.14 }), position: [0, h * 0.6, -l * 0.1], color: "#f1f5f9" },
        { name: "mast", parentJoint: "root", forgeKind: "rod", geometry: forge.rod({ radius: w * 0.035, length: h * 0.42 }), position: [0, h * 0.88, -l * 0.08], color: "#cbd5e1" },
        { name: "radar_ring", parentJoint: "radar_spin", forgeKind: "ring", geometry: forge.ring({ majorRadius: w * 0.16, minorRadius: w * 0.025 }), position: [0, h * 0.95, -l * 0.08], color: "#e2e8f0" },
        { name: "rudder", parentJoint: "rudder_yaw", forgeKind: "vane", geometry: forge.vane({ length: h * 0.32, width: l * 0.07, thickness: 0.14, taper: 0.7 }), position: [0, -h * 0.15, -l * 0.46], rotation: [0, 0, Math.PI * 0.5], color: "#991b1b" },
        { name: "propeller_hub", parentJoint: "propeller_spin", forgeKind: "collar", geometry: forge.collar({ innerRadius: 0.12, outerRadius: 0.32, height: 0.36 }), position: [0, -h * 0.18, -l * 0.42], rotation: [Math.PI * 0.5, 0, 0], color: "#b45309" }
      ]
    };
  }

  if (archetype === "bridge") {
    const towerX = w * 0.45;
    const towerZ = l * 0.28;
    const cableGeom = forge.rod({ radius: 0.09, length: Math.hypot(h * 0.6, l * 0.24) });
    return {
      joints: [
        { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
        { name: "draw_leaf_l", parent: "root", pivot: [0, h * 0.28, -l * 0.12], axis: [1, 0, 0], limitsRad: [0, 1.3], angleRad: 0 },
        { name: "draw_leaf_r", parent: "root", pivot: [0, h * 0.28, l * 0.12], axis: [1, 0, 0], limitsRad: [-1.3, 0], angleRad: 0 }
      ],
      parts: [
        { name: "deck_span", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w, height: h * 0.09, depth: l, bevel: 0.12 }), position: [0, h * 0.26, 0], color: "#475569" },
        { name: "tower_north", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.96, height: h, depth: l * 0.06, bevel: 0.14 }), position: [0, h * 0.5, towerZ], color: "#b91c1c" },
        { name: "tower_south", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.96, height: h, depth: l * 0.06, bevel: 0.14 }), position: [0, h * 0.5, -towerZ], color: "#b91c1c" },
        { name: "arch_rib", parentJoint: "root", forgeKind: "ring", geometry: forge.ring({ majorRadius: l * 0.24, minorRadius: 0.24 }), position: [0, h * 0.34, 0], rotation: [0, Math.PI * 0.5, 0], color: "#991b1b" },
        { name: "cable_ne", parentJoint: "root", forgeKind: "rod", geometry: cableGeom, position: [towerX, h * 0.62, towerZ * 0.5], rotation: [0.68, 0, 0], color: "#cbd5e1" },
        { name: "cable_nw", parentJoint: "root", forgeKind: "rod", geometry: cableGeom, position: [-towerX, h * 0.62, towerZ * 0.5], rotation: [0.68, 0, 0], color: "#cbd5e1" },
        { name: "draw_leaf", parentJoint: "draw_leaf_l", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.86, height: h * 0.06, depth: l * 0.22, bevel: 0.06 }), position: [0, h * 0.31, 0], color: "#64748b" }
      ]
    };
  }

  if (archetype === "building") {
    return {
      joints: [
        { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
        { name: "entry_door", parent: "root", pivot: [-w * 0.14, h * 0.08, l * 0.5], axis: [0, 1, 0], limitsRad: [0, 1.57], angleRad: 0 },
        { name: "louver_tilt", parent: "root", pivot: [0, h * 0.65, l * 0.51], axis: [1, 0, 0], limitsRad: [-0.8, 0.8], angleRad: 0 }
      ],
      parts: [
        { name: "plinth", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 1.06, height: h * 0.14, depth: l * 1.06, bevel: 0.18 }), position: [0, h * 0.07, 0], color: "#475569" },
        { name: "tower_core", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.9, height: h * 0.76, depth: l * 0.9, bevel: 0.22 }), position: [0, h * 0.5, 0], color: "#94a3b8" },
        { name: "cornice_collar", parentJoint: "root", forgeKind: "collar", geometry: forge.collar({ innerRadius: w * 0.32, outerRadius: w * 0.48, height: h * 0.05 }), position: [0, h * 0.89, 0], color: "#cbd5e1" },
        { name: "dome_crown", parentJoint: "root", forgeKind: "orb", geometry: forge.orb({ radius: w * 0.32, flattenY: 0.6 }), position: [0, h * 0.93, 0], color: "#38bdf8" },
        { name: "spire", parentJoint: "root", forgeKind: "rod", geometry: forge.rod({ radius: w * 0.025, length: h * 0.18 }), position: [0, h * 1.04, 0], color: "#e2e8f0" },
        { name: "solar_louvers", parentJoint: "louver_tilt", forgeKind: "vane", geometry: forge.vane({ length: w * 0.78, width: 0.45, thickness: 0.08, taper: 0.98 }), position: [0, h * 0.65, l * 0.48], color: "#1e293b" },
        { name: "door_leaf", parentJoint: "entry_door", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.22, height: h * 0.11, depth: 0.12, bevel: 0.03 }), position: [0, h * 0.06, l * 0.52], color: "#0f172a" }
      ]
    };
  }

  if (archetype === "aircraft") {
    const engineGeom = forge.collar({ innerRadius: h * 0.12, outerRadius: h * 0.19, height: l * 0.18 });
    return {
      joints: [
        { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
        { name: "aileron_l", parent: "root", pivot: [-w * 0.34, h * 0.42, -l * 0.08], axis: [1, 0, 0], limitsRad: [-0.55, 0.55], angleRad: 0 },
        { name: "aileron_r", parent: "root", pivot: [w * 0.34, h * 0.42, -l * 0.08], axis: [1, 0, 0], limitsRad: [-0.55, 0.55], angleRad: 0 },
        { name: "rudder_yaw", parent: "root", pivot: [0, h * 0.72, -l * 0.46], axis: [0, 1, 0], limitsRad: [-0.5, 0.5], angleRad: 0 },
        { name: "gear_retract", parent: "root", pivot: [0, h * 0.22, l * 0.22], axis: [1, 0, 0], limitsRad: [0, 1.57], angleRad: 0 }
      ],
      parts: [
        { name: "fuselage", parentJoint: "root", forgeKind: "rod", geometry: forge.rod({ radius: h * 0.24, length: l * 0.9 }), position: [0, h * 0.44, 0], rotation: [Math.PI * 0.5, 0, 0], color: "#e2e8f0" },
        { name: "nose_cone", parentJoint: "root", forgeKind: "orb", geometry: forge.orb({ radius: h * 0.23, flattenY: 1.4 }), position: [0, h * 0.44, l * 0.44], rotation: [Math.PI * 0.5, 0, 0], color: "#0284c7" },
        { name: "wing_left", parentJoint: "aileron_l", forgeKind: "vane", geometry: forge.vane({ length: w * 0.46, width: l * 0.22, thickness: h * 0.06, taper: 0.45 }), position: [-w * 0.26, h * 0.42, 0.05 * l], color: "#cbd5e1" },
        { name: "wing_right", parentJoint: "aileron_r", forgeKind: "vane", geometry: forge.vane({ length: w * 0.46, width: l * 0.22, thickness: h * 0.06, taper: 0.45 }), position: [w * 0.26, h * 0.42, 0.05 * l], rotation: [0, Math.PI, 0], color: "#cbd5e1" },
        { name: "tail_fin", parentJoint: "rudder_yaw", forgeKind: "vane", geometry: forge.vane({ length: h * 0.56, width: l * 0.16, thickness: 0.12, taper: 0.45 }), position: [0, h * 0.72, -l * 0.4], rotation: [0, 0, Math.PI * 0.5], color: "#0284c7" },
        { name: "engine_left", parentJoint: "root", forgeKind: "collar", geometry: engineGeom, position: [-w * 0.18, h * 0.34, l * 0.08], rotation: [Math.PI * 0.5, 0, 0], color: "#334155" },
        { name: "engine_right", parentJoint: "root", forgeKind: "collar", geometry: engineGeom, position: [w * 0.18, h * 0.34, l * 0.08], rotation: [Math.PI * 0.5, 0, 0], color: "#334155" },
        { name: "landing_gear", parentJoint: "gear_retract", forgeKind: "rod", geometry: forge.rod({ radius: 0.08, length: h * 0.28 }), position: [0, h * 0.16, l * 0.24], color: "#1e293b" }
      ]
    };
  }

  // mecha
  const shoulderGeom = forge.collar({ innerRadius: w * 0.08, outerRadius: w * 0.16, height: w * 0.22 });
  const armGeom = forge.rod({ radius: w * 0.085, length: h * 0.24 });
  const legGeom = forge.rod({ radius: w * 0.11, length: h * 0.38 });
  const footGeom = forge.beveledPlate({ width: w * 0.24, height: h * 0.08, depth: l * 0.38, bevel: 0.06 });
  return {
    joints: [
      { name: "root", parent: null, pivot: [0, 0, 0], axis: [0, 1, 0], limitsRad: [-Math.PI, Math.PI], angleRad: 0 },
      { name: "waist_yaw", parent: "root", pivot: [0, h * 0.52, 0], axis: [0, 1, 0], limitsRad: [-1.4, 1.4], angleRad: 0 },
      { name: "head_yaw", parent: "waist_yaw", pivot: [0, h * 0.86, 0], axis: [0, 1, 0], limitsRad: [-1.2, 1.2], angleRad: 0 },
      { name: "shoulder_l_pitch", parent: "waist_yaw", pivot: [-w * 0.42, h * 0.76, 0], axis: [1, 0, 0], limitsRad: [-2.4, 2.4], angleRad: 0 },
      { name: "shoulder_r_pitch", parent: "waist_yaw", pivot: [w * 0.42, h * 0.76, 0], axis: [1, 0, 0], limitsRad: [-2.4, 2.4], angleRad: 0 },
      { name: "hip_l_pitch", parent: "root", pivot: [-w * 0.22, h * 0.46, 0], axis: [1, 0, 0], limitsRad: [-1.4, 1.2], angleRad: 0 },
      { name: "hip_r_pitch", parent: "root", pivot: [w * 0.22, h * 0.46, 0], axis: [1, 0, 0], limitsRad: [-1.4, 1.2], angleRad: 0 }
    ],
    parts: [
      { name: "pelvis", parentJoint: "root", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.52, height: h * 0.14, depth: l * 0.42, bevel: 0.08 }), position: [0, h * 0.48, 0], color: "#334155" },
      { name: "torso", parentJoint: "waist_yaw", forgeKind: "beveledPlate", geometry: forge.beveledPlate({ width: w * 0.64, height: h * 0.28, depth: l * 0.5, bevel: 0.12 }), position: [0, h * 0.7, 0], color: "#0f766e" },
      { name: "head", parentJoint: "head_yaw", forgeKind: "orb", geometry: forge.orb({ radius: w * 0.16, flattenY: 0.85 }), position: [0, h * 0.9, 0], color: "#f59e0b" },
      { name: "shoulder_l", parentJoint: "shoulder_l_pitch", forgeKind: "collar", geometry: shoulderGeom, position: [-w * 0.42, h * 0.76, 0], rotation: [0, 0, Math.PI * 0.5], color: "#14b8a6" },
      { name: "shoulder_r", parentJoint: "shoulder_r_pitch", forgeKind: "collar", geometry: shoulderGeom, position: [w * 0.42, h * 0.76, 0], rotation: [0, 0, Math.PI * 0.5], color: "#14b8a6" },
      { name: "arm_l", parentJoint: "shoulder_l_pitch", forgeKind: "rod", geometry: armGeom, position: [-w * 0.44, h * 0.58, 0], color: "#64748b" },
      { name: "arm_r", parentJoint: "shoulder_r_pitch", forgeKind: "rod", geometry: armGeom, position: [w * 0.44, h * 0.58, 0], color: "#64748b" },
      { name: "leg_l", parentJoint: "hip_l_pitch", forgeKind: "rod", geometry: legGeom, position: [-w * 0.22, h * 0.26, 0], color: "#475569" },
      { name: "leg_r", parentJoint: "hip_r_pitch", forgeKind: "rod", geometry: legGeom, position: [w * 0.22, h * 0.26, 0], color: "#475569" },
      { name: "foot_l", parentJoint: "hip_l_pitch", forgeKind: "beveledPlate", geometry: footGeom, position: [-w * 0.22, h * 0.04, l * 0.06], color: "#1e293b" },
      { name: "foot_r", parentJoint: "hip_r_pitch", forgeKind: "beveledPlate", geometry: footGeom, position: [w * 0.22, h * 0.04, l * 0.06], color: "#1e293b" },
      { name: "wing_pack", parentJoint: "waist_yaw", forgeKind: "vane", geometry: forge.vane({ length: w * 0.92, width: l * 0.3, thickness: 0.14, taper: 0.5 }), position: [0, h * 0.76, -l * 0.34], color: "#f8fafc" }
    ]
  };
}

/**
 * Build a pure-code editable articulated procedural prefab rig backed by `BeveledGeometryForge`.
 * Agents can tweak individual part scales, offsets, rotations, colors, and materials via `options.parts`
 * or pose joints dynamically via `.setJointAngle(jointName, angleRad)`.
 */
export function buildArticulatedPrefab(
  options: AuraArticulatedPrefabOptions,
  forge: BeveledGeometryForge = DEFAULT_FORGE
): ArticulatedPrefabRig {
  if (!ARTICULATED_PREFAB_ARCHETYPES.includes(options.archetype)) {
    throw new RangeError(
      `Unsupported archetype "${String(options.archetype)}". Supported: ${ARTICULATED_PREFAB_ARCHETYPES.join(", ")}.`
    );
  }
  const dims = options.dimensions ?? DEFAULT_DIMENSIONS[options.archetype];
  if (!Array.isArray(dims) || dims.length !== 3) {
    throw new RangeError("dimensions must be a 3-tuple [width, height, length].");
  }
  assertPositive(dims[0], "dimensions[0]");
  assertPositive(dims[1], "dimensions[1]");
  assertPositive(dims[2], "dimensions[2]");

  const seed = (options.seed ?? 1) | 0;
  const style = options.style ?? "hard-surface";
  const name = options.name ?? `articulated-${options.archetype}`;

  const blueprint = buildArchetypeBlueprint(options.archetype, dims, forge);
  const jointMap: Record<string, ArticulatedJoint> = {};
  for (const j of blueprint.joints) {
    jointMap[j.name] = { ...j };
  }

  const partMap: Record<string, ArticulatedPart> = {};
  let totalVertices = 0;
  let totalTriangles = 0;

  for (const p of blueprint.parts) {
    const override = options.parts?.[p.name];
    const baseRot: AuraVec3 = p.rotation ?? [0, 0, 0];
    const pos: AuraVec3 = override?.offset
      ? [p.position[0] + override.offset[0], p.position[1] + override.offset[1], p.position[2] + override.offset[2]]
      : p.position;
    const rot: AuraVec3 = override?.rotation
      ? [baseRot[0] + override.rotation[0], baseRot[1] + override.rotation[1], baseRot[2] + override.rotation[2]]
      : baseRot;
    const scale: AuraVec3 = override?.scale ? [override.scale[0], override.scale[1], override.scale[2]] : [1, 1, 1];
    const color = typeof override?.color === "string" ? override.color : p.color;

    partMap[p.name] = {
      name: p.name,
      parentJoint: p.parentJoint,
      forgeKind: p.forgeKind,
      geometry: p.geometry,
      position: pos,
      rotation: rot,
      scale,
      color,
      material: override?.material
    };
    totalVertices += p.geometry.vertexCount;
    totalTriangles += p.geometry.triangleCount;
  }

  const jointNames = Object.keys(jointMap);
  const partNames = Object.keys(partMap);

  const rig: ArticulatedPrefabRig = {
    name,
    archetype: options.archetype,
    seed,
    style,
    dimensions: [dims[0], dims[1], dims[2]],
    joints: jointMap,
    parts: partMap,
    jointNames,
    partNames,
    totalVertices,
    totalTriangles,
    setJointAngle(jointName: string, angleRad: number): number {
      const joint = jointMap[jointName];
      if (!joint) {
        throw new RangeError(`Unknown joint "${jointName}" on archetype "${options.archetype}".`);
      }
      if (!Number.isFinite(angleRad)) {
        throw new RangeError(`angleRad must be finite (got ${String(angleRad)}).`);
      }
      const clamped = Math.max(joint.limitsRad[0], Math.min(joint.limitsRad[1], angleRad));
      jointMap[jointName] = { ...joint, angleRad: clamped };
      return clamped;
    },
    toSceneGroup(): AuraGroupNode {
      const children: AuraPrimitiveNode[] = [];
      for (const part of Object.values(partMap)) {
        const customGeo = defineAuraCustomGeometry({
          positions: part.geometry.positions,
          normals: part.geometry.normals,
          uvs: part.geometry.uvs,
          indices: part.geometry.indices
        });
        const mat: AuraMaterialSpec = part.material ?? {
          color: part.color,
          roughness: 0.34,
          metallic: 0.42
        };
        const joint = jointMap[part.parentJoint];
        const jAngle = joint?.angleRad ?? 0;
        const jAxis = joint?.axis ?? [0, 1, 0];
        const effectiveRot: AuraVec3 = [
          part.rotation[0] + jAxis[0] * jAngle,
          part.rotation[1] + jAxis[1] * jAngle,
          part.rotation[2] + jAxis[2] * jAngle
        ];
        children.push(
          primitive("custom", {
            name: `${name}:${part.name}`,
            geometry: customGeo,
            material: mat,
            position: part.position,
            rotation: effectiveRot,
            scale: part.scale
          }).toJSON()
        );
      }
      return group(name, children).toJSON();
    }
  };

  return rig;
}
