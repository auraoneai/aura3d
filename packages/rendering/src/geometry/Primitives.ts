/**
 * C-07 (PRD-01) — the single primitive-geometry factory. Routes every
 * `AuraBuiltinPrimitive` to the extended `Geometry` generators with C-27 tier
 * halving (`primitiveSegments: "half"`), capsule folding of `size ⊙ localScale`
 * (PRD §6.3) and a bounded param-keyed CPU template cache. Each caller owns
 * its geometry and buffers; per-mount pooling handles shared uploads.
 *
 * Engine routing (createProductionPrimitiveMesh, index.ts) is lane 15's
 * bridge behind `A3D_QR_CORE` (request Q-15-2); lane-01 scenes reach this
 * through the `@aura3d/rendering` public entry directly.
 *
 * `AuraBuiltinPrimitive` is mirrored locally — @aura3d/rendering must not gain
 * an engine dependency edge; the union stays string-identical (C-07).
 */

import { Geometry, type GeometryMorphTarget } from "../Geometry";
import { IndexBuffer } from "../IndexBuffer";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat, type VertexAttributeDescriptor, type VertexStreamDescriptor } from "../VertexFormat";
import type { AuraPrimitiveTessellation } from "../contracts/geometry";
import type { AuraQualityTierSettings } from "../contracts/quality";
import { coneParityMesh, cylinderParityMesh } from "./Cone";
import { circleParityMesh } from "./Circle";
import { ringParityMesh } from "./Ring";
import { torusKnotParityMesh } from "./TorusKnot";
import { polyhedronParityMesh } from "./Polyhedron";
import { roundedBoxParityMesh } from "./RoundedBox";
import { tubeParityMesh } from "./Tube";
import { latheParityMesh } from "./Lathe";
import { extrudeParityMesh } from "./Extrude";
import { shapeParityMesh } from "./Shape";
import { parityMeshToGeometry } from "./Support";

export type AuraPrimitiveKind =
  | "box" | "sphere" | "plane" | "cylinder" | "capsule" | "torus"
  | "cone" | "circle" | "ring" | "tube" | "lathe" | "extrude" | "shape"
  | "torusKnot" | "polyhedron" | "roundedBox";

/**
 * threejs-parity SG-03 — rendering-side mirror of the frozen
 * `AuraPrimitiveParams` (`AA/nodes/types.ts`), so the widened generator union
 * reads three's constructor args without an engine dependency edge. Every
 * field optional; generators apply three's own defaults.
 */
export interface AuraParityPrimitiveParams extends AuraPrimitiveTessellation {
  /** Generate stable axis face slots on a box or side and cap slots on a cylinder. */
  readonly materialGroups?: boolean;
  /** Plane layout, default XZ facing +Y. XY faces +Z. */
  readonly orientation?: "xz" | "xy";
  /** Torus major arc in radians. radialSegments divides the ring, tubularSegments divides the tube. */
  readonly arc?: number;
  /** Capsule straight section length, excluding both hemispheres. */
  readonly bodyHeight?: number;
  readonly radius?: number;
  readonly height?: number;
  readonly innerRadius?: number;
  readonly outerRadius?: number;
  readonly thetaStart?: number;
  readonly thetaLength?: number;
  readonly thetaSegments?: number;
  readonly phiStart?: number;
  readonly phiLength?: number;
  readonly phiSegments?: number;
  readonly segments?: number;
  readonly tubeRadius?: number;
  readonly p?: number;
  readonly q?: number;
  readonly detail?: number;
  readonly variant?: "tetrahedron" | "octahedron" | "icosahedron" | "dodecahedron";
  readonly path?: unknown;
  readonly extrudePath?: unknown;
  readonly uvGenerator?: import("./Extrude").ExtrudeParityParams["uvGenerator"];
  readonly points?: readonly (readonly number[])[];
  readonly shape?: unknown;
  readonly curveSegments?: number;
  readonly extrusionMode?: "linear";
  readonly depth?: number;
  readonly steps?: number;
  readonly bevelEnabled?: boolean;
  readonly bevelThickness?: number;
  readonly bevelSize?: number;
  readonly bevelOffset?: number;
  readonly bevelSegments?: number;
  readonly closed?: boolean;
  /** Rounded box UV layout: "grid" (three.js default) or "arcLength" (equalized texel density across bevels). */
  readonly uvLayout?: "grid" | "arcLength";
}

// Base radius of the unit cone. It equals the unit cylinder and sphere radius,
// so a cone fills the same 1 x 1 x 1 box and a node `size` reads as width,
// height and depth. `params.radius` overrides it.
const UNIT_CONE_RADIUS = 0.5;

const halve = (segments: number | undefined, fallback: number, min: number): number =>
  Math.max(min, Math.floor((segments ?? fallback) / 2));
const full = (segments: number | undefined, fallback: number, min: number): number =>
  Math.max(min, Math.floor(segments ?? fallback));

/**
 * Cache key: primitive + every resolved generator parameter, so two calls with
 * equal params reuse one CPU template. Each consumer receives independent
 * geometry and buffer ownership. The capsule key includes exact folded
 * dimensions, ellipticity and body subdivisions.
 */
interface PrimitiveTemplate {
  readonly attributes: readonly VertexAttributeDescriptor[];
  readonly streams: readonly VertexStreamDescriptor[];
  readonly vertexStreams: readonly { readonly slot: number; readonly count: number; readonly bytes: Uint8Array }[];
  readonly indices: Uint16Array | Uint32Array | null;
  readonly topology: Geometry["topology"];
  readonly bounds: Geometry["bounds"];
  readonly groups: Geometry["groups"];
  readonly drawRange: Geometry["drawRange"];
  readonly morphTargets: Geometry["morphTargets"];
  readonly byteSize: number;
}

// Templates contain CPU bytes only and are never exposed or uploaded. Bound
// both entry count and retained bytes because callers can vary tessellation.
const MAX_TEMPLATE_COUNT = 128;
const MAX_TEMPLATE_BYTES = 32 * 1024 * 1024;
const cache = new Map<string, PrimitiveTemplate>();
let cachedBytes = 0;

export function primitiveGeometryCacheSize(): number {
  return cache.size;
}

/** Clear private CPU templates; existing caller-owned geometries remain valid. */
export function clearPrimitiveGeometryCache(): void {
  cache.clear();
  cachedBytes = 0;
}

/** Copy all present packed channels; a cached template must never alias its source. */
function copyTemplateMorphTarget(target: GeometryMorphTarget, vertexCount: number): GeometryMorphTarget {
  if (!target || typeof target !== "object") throw new TypeError("Primitive template has an invalid morph target.");
  const copy = (channel: GeometryMorphTarget["positions"], label: string, allowVec4 = false): Float32Array | number[] => {
    if (!(channel instanceof Float32Array) && !Array.isArray(channel)) {
      throw new TypeError(`Primitive template morph ${label} must be a packed float array.`);
    }
    const validLength = channel.length === vertexCount * 3 || (allowVec4 && channel.length === vertexCount * 4);
    if (!validLength) {
      throw new Error(`Primitive template morph ${label} count does not match the vertex count.`);
    }
    const result = channel instanceof Float32Array ? new Float32Array(channel.length) : new Array<number>(channel.length);
    for (let i = 0; i < channel.length; i += 1) {
      const value = channel[i];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`Primitive template morph ${label} data must be finite.`);
      }
      result[i] = value;
    }
    return result;
  };
  const { positions: sourcePositions, normals: sourceNormals, tangents: sourceTangents, colors: sourceColors, ...metadata } = target;
  return {
    ...metadata,
    positions: copy(sourcePositions, "position"),
    ...(sourceNormals === undefined ? {} : { normals: copy(sourceNormals, "normal") }),
    ...(sourceTangents === undefined ? {} : { tangents: copy(sourceTangents, "tangent") }),
    ...(sourceColors === undefined ? {} : { colors: copy(sourceColors, "color", true) })
  };
}

function morphChannelBytes(channel: GeometryMorphTarget["positions"]): number {
  // Number arrays use at least eight bytes per numeric element; Float32Array
  // storage has an exact byteLength. Object overhead is accounted for below.
  return channel instanceof Float32Array ? channel.byteLength : channel.length * 8;
}

function snapshotTemplate(source: Geometry): PrimitiveTemplate {
  const format = source.vertexBuffer.format;
  const attributes = format.attributes.map((attribute) => ({
    semantic: attribute.semantic, components: attribute.components, offset: attribute.offset,
    type: attribute.type, normalized: attribute.normalized, integer: attribute.integer,
    bufferSlot: attribute.bufferSlot, shaderLocation: attribute.shaderLocation, shaderName: attribute.shaderName
  }));
  const streams = format.streams.map((stream) => ({ ...stream }));
  const vertexStreams = streams.map((stream) => {
    const buffer = source.getVertexBuffer(stream.slot);
    return { slot: stream.slot, count: buffer.vertexCount, bytes: buffer.readBytes() };
  });
  const indices = source.indexBuffer?.data.slice() ?? null;
  const bounds = { min: [...source.bounds.min] as [number, number, number], max: [...source.bounds.max] as [number, number, number] };
  const groups = source.groups?.map((group) => ({ ...group }));
  const drawRange = source.drawRange ? { ...source.drawRange } : undefined;
  const morphTargets = source.morphTargets?.map((target) => copyTemplateMorphTarget(target, source.vertexBuffer.vertexCount));
  const byteSize = vertexStreams.reduce((sum, stream) => sum + stream.bytes.byteLength, indices?.byteLength ?? 0)
    + attributes.length * 128 + streams.length * 64 + (groups?.length ?? 0) * 32
    + (morphTargets?.reduce((sum, target) => sum + 64 + morphChannelBytes(target.positions)
      + (target.normals === undefined ? 0 : morphChannelBytes(target.normals))
      + (target.tangents === undefined ? 0 : morphChannelBytes(target.tangents))
      + (target.colors === undefined ? 0 : morphChannelBytes(target.colors)), 0) ?? 0) + 256;
  return { attributes, streams, vertexStreams, indices, topology: source.topology, bounds, groups, drawRange, morphTargets, byteSize };
}

function instantiateTemplate(template: PrimitiveTemplate): Geometry {
  const format = new VertexFormat(template.attributes, template.streams.find((stream) => stream.slot === 0)!.stride, template.streams);
  const vertices: VertexBuffer[] = [];
  let indices: IndexBuffer | null = null;
  try {
    for (const stream of template.vertexStreams) {
      const buffer = new VertexBuffer(format, stream.count, stream.slot);
      vertices.push(buffer);
      buffer.writeBytes(0, stream.bytes);
    }
    if (template.indices) indices = new IndexBuffer(template.indices, vertices[0]!.vertexCount);
    const bounds = { min: [...template.bounds.min] as [number, number, number], max: [...template.bounds.max] as [number, number, number] };
    const result = new Geometry(vertices[0]!, indices, template.topology, bounds, vertices.slice(1));
    result.groups = template.groups?.map((group) => ({ ...group }));
    result.drawRange = template.drawRange ? { ...template.drawRange } : undefined;
    result.morphTargets = template.morphTargets?.map((target) => copyTemplateMorphTarget(target, result.vertexBuffer.vertexCount));
    return result;
  } catch (error) {
    for (const buffer of vertices) { try { buffer.dispose(); } catch { /* Preserve the construction error. */ } }
    try { indices?.dispose(); } catch { /* Preserve the construction error. */ }
    throw error;
  }
}

function cacheTemplate(key: string, template: PrimitiveTemplate): void {
  if (template.byteSize > MAX_TEMPLATE_BYTES) return;
  while (cache.size >= MAX_TEMPLATE_COUNT || cachedBytes + template.byteSize > MAX_TEMPLATE_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cachedBytes -= cache.get(oldest)!.byteSize;
    cache.delete(oldest);
  }
  cache.set(key, template);
  cachedBytes += template.byteSize;
}

/**
 * C-07 `createPrimitiveGeometry`. `effectiveDimensions` is `size ⊙ localScale`
 * resolved by the caller; it drives capsule folding (and is ignored for other
 * primitives, which stay unit-sized and take their shape from the node matrix).
 */
export function createPrimitiveGeometry(
  primitive: AuraPrimitiveKind,
  params: AuraParityPrimitiveParams | undefined,
  tier: Pick<AuraQualityTierSettings, "primitiveSegments"> & {
    /** Scales only the DEFAULT segment counts (explicit `params` are honoured as authored). Dense instanced nodes pass < 1. */
    readonly defaultSegmentScale?: number;
  },
  effectiveDimensions?: readonly [number, number, number]
): Geometry {
  const half = tier.primitiveSegments === "half";
  const defaultScale = tier.defaultSegmentScale ?? 1;
  const seg = (v: number | undefined, fb: number, min: number): number => {
    const requested = v ?? fb * defaultScale;
    return half ? halve(requested, fb, min) : full(requested, fb, min);
  };

  let key: string;
  let build: () => Geometry;
  switch (primitive) {
    case "sphere": {
      const width = seg(params?.widthSegments, 64, 3);
      const height = seg(params?.heightSegments, 32, 2);
      const { phiStart, phiLength, thetaStart, thetaLength } = params ?? {};
      key = `sphere|${width}|${height}|${phiStart}|${phiLength}|${thetaStart}|${thetaLength}`;
      build = () => Geometry.uvSphere(0.5, width, height, { textured: true, phiStart, phiLength, thetaStart, thetaLength });
      break;
    }
    case "cylinder": {
      const radial = seg(params?.radialSegments, 48, 3);
      const heightSegs = Math.max(1, Math.floor(params?.heightSegments ?? 1));
      const radiusTop = params?.radiusTop ?? 0.5;
      const radiusBottom = params?.radiusBottom ?? 0.5;
      const openEnded = params?.openEnded ?? false;
      const { thetaStart, thetaLength, materialGroups } = params ?? {};
      const swept = thetaStart !== undefined || thetaLength !== undefined || materialGroups === true;
      key = `cylinder|${radial}|${heightSegs}|${radiusTop}|${radiusBottom}|${openEnded}|${thetaStart}|${thetaLength}|${materialGroups}`;
      build = () => {
        const profile = { radiusTop, radiusBottom, height: 1, heightSegments: heightSegs, openEnded };
        if (!swept) return Geometry.cylinder({ ...profile, segments: radial, textured: true });
        if (radiusTop < 0 || radiusBottom < 0 || radiusTop + radiusBottom === 0) {
          throw new RangeError("Cylinder requires nonnegative radii with at least one positive radius");
        }
        if (thetaLength !== undefined && (thetaLength <= 0 || thetaLength > 2 * Math.PI)) {
          throw new RangeError("Cylinder requires a positive thetaLength up to 2π");
        }
        const geometry = parityMeshToGeometry(cylinderParityMesh({ ...profile, radialSegments: radial, thetaStart, thetaLength }));
        if (materialGroups === false) geometry.groups = undefined;
        return geometry;
      };
      break;
    }
    case "capsule": {
      const radial = seg(params?.radialSegments, 32, 3);
      const cap = seg(params?.capSegments, 8, 2);
      // Fold the node dimensions unless an explicit radius or body length overrides them.
      const [dx, dy, dz] = effectiveDimensions ?? [1, 1, 1];
      const heightSegments = params?.heightSegments ?? 1;
      if (params?.bodyHeight !== undefined && (!Number.isFinite(params.bodyHeight) || params.bodyHeight < 0)) {
        throw new RangeError("Capsule bodyHeight must be finite and nonnegative");
      }
      // rx = radius·ellipticity = Dz/2·(Dx/Dz) = Dx/2, rz = Dz/2 — exact semi-axes.
      const baseRadius = params?.radius ?? Math.abs(dz) / 2;
      const ellipticity = params?.radius === undefined && baseRadius > 1e-12 ? Math.abs(dx) / Math.abs(dz) : 1;
      const height = params?.bodyHeight === undefined
        ? Math.max(Math.abs(dy), 2 * baseRadius)
        : params.bodyHeight + 2 * baseRadius;
      key = `capsule|${radial}|${cap}|${heightSegments}|${baseRadius}|${ellipticity}|${height}`;
      build = () => Geometry.capsule({ radius: baseRadius, height, heightSegments, segments: radial, rings: cap, ellipticity, textured: true });
      break;
    }
    case "torus": {
      const radial = seg(params?.radialSegments, 64, 3);
      const tubular = seg(params?.tubularSegments, 16, 3);
      const tube = params?.tube ?? 0.045;
      const { radius = 0.43, arc = 2 * Math.PI, thetaStart = 0, thetaLength = 2 * Math.PI } = params ?? {};
      key = `torus|${radial}|${tubular}|${tube}|${radius}|${arc}|${thetaStart}|${thetaLength}`;
      build = () => Geometry.torus({ radius, tube, arc, thetaStart, thetaLength, radialSegments: radial, tubularSegments: tubular });
      break;
    }
    case "plane": {
      const width = Math.max(1, Math.floor(params?.widthSegments ?? 1));
      const height = Math.max(1, Math.floor(params?.heightSegments ?? 1));
      const orientation = params?.orientation ?? "xz";
      key = `plane|${width}|${height}|${orientation}`;
      build = () => Geometry.litPlane({ widthSegments: width, heightSegments: height, orientation, textured: true });
      break;
    }
    case "box": {
      const width = Math.max(1, Math.floor(params?.widthSegments ?? 1));
      const height = Math.max(1, Math.floor(params?.heightSegments ?? 1));
      const depth = Math.max(1, Math.floor(params?.depthSegments ?? 1));
      const materialGroups = params?.materialGroups ?? false;
      key = `box|${width}|${height}|${depth}|${materialGroups}`;
      build = () => Geometry.box({ widthSegments: width, heightSegments: height, depthSegments: depth, materialGroups });
      break;
    }

    // ── SG-03 / L2-01+02: three-parity generators (exact buffer order) ────
    case "cone": {
      const radial = seg(params?.radialSegments, 32, 3);
      const heightSegs = Math.max(1, Math.floor(params?.heightSegments ?? 1));
      // Unit-sized like the cylinder and the sphere: base diameter 1, height 1.
      // `params.radius: 1` gives the former double-width cone.
      const radius = params?.radius ?? params?.radiusBottom ?? UNIT_CONE_RADIUS;
      const height = params?.height ?? 1;
      const openEnded = params?.openEnded ?? false;
      const thetaStart = params?.thetaStart ?? 0;
      const thetaLength = params?.thetaLength ?? Math.PI * 2;
      key = `cone|${radial}|${heightSegs}|${radius}|${height}|${openEnded}|${thetaStart}|${thetaLength}`;
      build = () =>
        parityMeshToGeometry(coneParityMesh({ radius, height, radialSegments: radial, heightSegments: heightSegs, openEnded, thetaStart, thetaLength }));
      break;
    }
    case "circle": {
      const segments = seg(params?.thetaSegments ?? params?.radialSegments, 32, 3);
      const radius = params?.radius ?? 1;
      const thetaStart = params?.thetaStart ?? 0;
      const thetaLength = params?.thetaLength ?? Math.PI * 2;
      key = `circle|${segments}|${radius}|${thetaStart}|${thetaLength}`;
      build = () => parityMeshToGeometry(circleParityMesh({ radius, segments, thetaStart, thetaLength }));
      break;
    }
    case "ring": {
      const thetaSegments = seg(params?.thetaSegments ?? params?.radialSegments, 32, 3);
      const phiSegments = Math.max(1, Math.floor(params?.phiSegments ?? 1));
      const innerRadius = params?.innerRadius ?? 0.5;
      const outerRadius = params?.outerRadius ?? params?.radius ?? 1;
      const thetaStart = params?.thetaStart ?? 0;
      const thetaLength = params?.thetaLength ?? Math.PI * 2;
      key = `ring|${thetaSegments}|${phiSegments}|${innerRadius}|${outerRadius}|${thetaStart}|${thetaLength}`;
      build = () =>
        parityMeshToGeometry(ringParityMesh({ innerRadius, outerRadius, thetaSegments, phiSegments, thetaStart, thetaLength }));
      break;
    }
    case "torusKnot": {
      const tubular = seg(params?.tubularSegments, 64, 3);
      const radial = seg(params?.radialSegments, 8, 3);
      const radius = params?.radius ?? 1;
      const tube = params?.tubeRadius ?? params?.tube ?? 0.4;
      const p = params?.p ?? 2;
      const q = params?.q ?? 3;
      key = `torusKnot|${tubular}|${radial}|${radius}|${tube}|${p}|${q}`;
      build = () =>
        parityMeshToGeometry(torusKnotParityMesh({ radius, tube, tubularSegments: tubular, radialSegments: radial, p, q }));
      break;
    }
    case "polyhedron": {
      const variant = params?.variant ?? "icosahedron";
      const radius = params?.radius ?? 1;
      const detail = half ? Math.max(0, Math.floor((params?.detail ?? 0) / 2)) : Math.floor(params?.detail ?? 0);
      key = `polyhedron|${variant}|${radius}|${detail}`;
      build = () => parityMeshToGeometry(polyhedronParityMesh({ radius, detail, variant }));
      break;
    }
    case "roundedBox": {
      const segments = Math.max(1, Math.floor(params?.widthSegments ?? params?.radialSegments ?? 2));
      const radius = params?.radius ?? 0.1;
      const uvLayout = params?.uvLayout ?? "grid";
      const [w, h, d] = effectiveDimensions ?? [1, 1, 1];
      key = `roundedBox|${segments}|${radius}|${w}|${h}|${d}|${uvLayout}`;
      build = () =>
        parityMeshToGeometry(roundedBoxParityMesh({ width: Math.abs(w), height: Math.abs(h), depth: Math.abs(d), segments, radius, uvLayout }));
      break;
    }
    case "tube": {
      if (params?.path === undefined) {
        throw new Error('createPrimitiveGeometry: "tube" requires params.path (a Curve or point list)');
      }
      const tubular = seg(params?.tubularSegments, 64, 3);
      const radial = seg(params?.radialSegments, 8, 3);
      const radius = params?.radius ?? 1;
      const closed = params?.closed ?? false;
      // Data-dependent (curve object) — no param-keyed cache entry.
      return parityMeshToGeometry(tubeParityMesh({ path: params.path, tubularSegments: tubular, radius, radialSegments: radial, closed }));
    }
    case "lathe": {
      const points = (params?.points ?? []).map((p, index) => {
        if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3) || (p.length === 3 && p[2] !== 0)) {
          throw new RangeError(`Lathe points[${index}] must be [radius, height] or a legacy tuple with Z = 0`);
        }
        return [p[0]!, p[1]!] as const;
      });
      if (points.length < 2) {
        throw new Error('createPrimitiveGeometry: "lathe" requires params.points (a 2D profile of at least two points)');
      }
      const segments = seg(params?.radialSegments ?? params?.segments, 12, 3);
      const phiStart = params?.phiStart ?? 0;
      const phiLength = params?.phiLength ?? Math.PI * 2;
      return parityMeshToGeometry(latheParityMesh({ points, segments, phiStart, phiLength }));
    }
    case "extrude": {
      if (params?.shape === undefined) {
        throw new Error('createPrimitiveGeometry: "extrude" requires params.shape');
      }
      const linear = params.extrusionMode === "linear";
      if (params.path != null && params.extrudePath != null) {
        throw new RangeError("Extrusion accepts either path or extrudePath.");
      }
      return parityMeshToGeometry(extrudeParityMesh({
        shape: params.shape,
        curveSegments: params.curveSegments,
        extrusionMode: params.extrusionMode,
        steps: linear ? params.steps : Math.max(1, Math.floor(params.steps ?? 1)),
        depth: params?.depth ?? 1,
        bevelEnabled: linear ? params.bevelEnabled : params.bevelEnabled ?? true,
        bevelThickness: params?.bevelThickness,
        bevelSize: params?.bevelSize,
        bevelOffset: params?.bevelOffset,
        bevelSegments: linear ? params.bevelSegments : Math.max(0, Math.floor(params.bevelSegments ?? 3)),
        uvGenerator: params.uvGenerator,
        extrudePath: params.extrudePath ?? params.path
      }));
    }
    case "shape": {
      if (params?.shape === undefined) {
        throw new Error('createPrimitiveGeometry: "shape" requires params.shape (a Shape or point list)');
      }
      return parityMeshToGeometry(shapeParityMesh({ shape: params.shape, curveSegments: params.curveSegments }));
    }
    default:
      throw new Error(`createPrimitiveGeometry: unknown primitive "${String(primitive)}"`);
  }

  let template = cache.get(key);
  if (template) {
    // Maintain least-recently-used order without changing the cached payload.
    cache.delete(key);
    cache.set(key, template);
  } else {
    const source = build();
    try { template = snapshotTemplate(source); }
    finally { source.dispose(); }
    cacheTemplate(key, template);
  }
  return instantiateTemplate(template);
}
