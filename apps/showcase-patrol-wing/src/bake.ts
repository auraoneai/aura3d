// Patrol Wing static baker: merges static primitive parts into one mesh per
// material, so the airbase and landmark assemblies (hundreds of boxes,
// cylinders and lathes) cost one draw call per material instead of one per
// part. Runtime nodes, text, groups and anything with a non-default
// transform order stay as their own nodes.
//
// The generated unit shapes match the engine's primitive conventions:
// box 1 m centred; cylinder radius 0.5 (radiusTop/radiusBottom params),
// height 1, centred; cone radius 1 (params.radius) and height 1 centred,
// apex up; sphere radius 0.5; torus major radius 0.43 in the XY plane with
// `params.tube`. Rotation is the engine default ZYX Euler, which is the
// order mergeStatic composes (R = Rz * Ry * Rx).
import { geometry, mergeStaticByKey, type AuraCustomGeometrySpec, type AuraMaterialSpec, type AuraNodeInput, type AuraStaticPart } from "@aura3d/engine";

type V2 = [number, number];
type V3 = [number, number, number];

class MeshBuilder {
  readonly positions: V3[] = [];
  readonly normals: V3[] = [];
  readonly uvs: V2[] = [];
  readonly indices: number[] = [];

  vertex(p: V3, n: V3, uv: V2): number {
    this.positions.push(p);
    this.normals.push(n);
    this.uvs.push(uv);
    return this.positions.length - 1;
  }

  /** Triangle wound counter-clockwise when seen from the side its vertex normals face. */
  tri(a: number, b: number, c: number): void {
    const pa = this.positions[a]!, pb = this.positions[b]!, pc = this.positions[c]!;
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const na = this.normals[a]!, nb = this.normals[b]!, nc = this.normals[c]!;
    const dot = gx * (na[0] + nb[0] + nc[0]) + gy * (na[1] + nb[1] + nc[1]) + gz * (na[2] + nb[2] + nc[2]);
    if (dot >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  build(): AuraCustomGeometrySpec {
    return geometry.define({ positions: this.positions, normals: this.normals, uvs: this.uvs, indices: this.indices });
  }
}

const cache = new Map<string, AuraCustomGeometrySpec>();
const cached = (key: string, make: () => AuraCustomGeometrySpec): AuraCustomGeometrySpec => {
  let g = cache.get(key);
  if (!g) {
    g = make();
    cache.set(key, g);
  }
  return g;
};

export function unitBox(): AuraCustomGeometrySpec {
  return cached("box", () => {
    const m = new MeshBuilder();
    const faces: [V3, V3, V3][] = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]]
    ];
    for (const [n, u, v] of faces) {
      const c: V3 = [n[0] * 0.5, n[1] * 0.5, n[2] * 0.5];
      const at = (su: number, sv: number): V3 => [c[0] + (u[0] * su + v[0] * sv) * 0.5, c[1] + (u[1] * su + v[1] * sv) * 0.5, c[2] + (u[2] * su + v[2] * sv) * 0.5];
      m.quad(m.vertex(at(-1, -1), n, [0, 0]), m.vertex(at(1, -1), n, [1, 0]), m.vertex(at(1, 1), n, [1, 1]), m.vertex(at(-1, 1), n, [0, 1]));
    }
    return m.build();
  });
}

/** Cylinder or frustum, height 1 centred on the origin; a zero radius makes a cone. */
export function unitCylinder(segments: number, radiusTop = 0.5, radiusBottom = 0.5, caps = true): AuraCustomGeometrySpec {
  return cached(`cyl|${segments}|${radiusTop}|${radiusBottom}|${caps}`, () => {
    const m = new MeshBuilder();
    const slope = radiusBottom - radiusTop;
    for (let i = 0; i < segments; i += 1) {
      const u0 = i / segments, u1 = (i + 1) / segments;
      const a0 = u0 * Math.PI * 2, a1 = u1 * Math.PI * 2;
      const n = (a: number): V3 => {
        const l = Math.hypot(1, slope);
        return [Math.cos(a) / l, slope / l, Math.sin(a) / l];
      };
      const b0 = m.vertex([Math.cos(a0) * radiusBottom, -0.5, Math.sin(a0) * radiusBottom], n(a0), [u0, 0]);
      const b1 = m.vertex([Math.cos(a1) * radiusBottom, -0.5, Math.sin(a1) * radiusBottom], n(a1), [u1, 0]);
      const t0 = m.vertex([Math.cos(a0) * radiusTop, 0.5, Math.sin(a0) * radiusTop], n(a0), [u0, 1]);
      const t1 = m.vertex([Math.cos(a1) * radiusTop, 0.5, Math.sin(a1) * radiusTop], n(a1), [u1, 1]);
      if (radiusTop > 0) m.tri(b0, t0, t1);
      if (radiusBottom > 0) m.tri(b0, t1, b1);
      if (caps && radiusTop > 0) {
        const c = m.vertex([0, 0.5, 0], [0, 1, 0], [0.5, 0.5]);
        m.tri(
          c,
          m.vertex([Math.cos(a0) * radiusTop, 0.5, Math.sin(a0) * radiusTop], [0, 1, 0], [0.5 + 0.5 * Math.cos(a0), 0.5 + 0.5 * Math.sin(a0)]),
          m.vertex([Math.cos(a1) * radiusTop, 0.5, Math.sin(a1) * radiusTop], [0, 1, 0], [0.5 + 0.5 * Math.cos(a1), 0.5 + 0.5 * Math.sin(a1)])
        );
      }
      if (caps && radiusBottom > 0) {
        const c = m.vertex([0, -0.5, 0], [0, -1, 0], [0.5, 0.5]);
        m.tri(
          c,
          m.vertex([Math.cos(a0) * radiusBottom, -0.5, Math.sin(a0) * radiusBottom], [0, -1, 0], [0.5 + 0.5 * Math.cos(a0), 0.5 + 0.5 * Math.sin(a0)]),
          m.vertex([Math.cos(a1) * radiusBottom, -0.5, Math.sin(a1) * radiusBottom], [0, -1, 0], [0.5 + 0.5 * Math.cos(a1), 0.5 + 0.5 * Math.sin(a1)])
        );
      }
    }
    return m.build();
  });
}

export function unitSphere(width = 14, height = 9): AuraCustomGeometrySpec {
  return cached(`sphere|${width}|${height}`, () => {
    const m = new MeshBuilder();
    const ring: number[][] = [];
    for (let j = 0; j <= height; j += 1) {
      const v = j / height;
      const t = v * Math.PI;
      const row: number[] = [];
      for (let i = 0; i <= width; i += 1) {
        const u = i / width;
        const a = u * Math.PI * 2;
        const n: V3 = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
        row.push(m.vertex([n[0] * 0.5, n[1] * 0.5, n[2] * 0.5], n, [u, v]));
      }
      ring.push(row);
    }
    for (let j = 0; j < height; j += 1) {
      for (let i = 0; i < width; i += 1) {
        const a = ring[j]![i]!, b = ring[j]![i + 1]!, c = ring[j + 1]![i + 1]!, d = ring[j + 1]![i]!;
        if (j > 0) m.tri(a, b, c);
        if (j < height - 1) m.tri(a, c, d);
      }
    }
    return m.build();
  });
}

/**
 * Capsule fitted to a 1 x 1 x 1 box like the engine's folded capsule: for a
 * node scale (sx, sy, sz) the merged copy is built at that size directly
 * (hemispherical ends of radius min(sx, sz) / 2, ellipse in x/z), so it is
 * merged with scale 1.
 */
export function sizedCapsule(sx: number, sy: number, sz: number, radial = 14, rings = 4): AuraCustomGeometrySpec {
  return cached(`capsule|${sx.toFixed(3)}|${sy.toFixed(3)}|${sz.toFixed(3)}`, () => {
    const m = new MeshBuilder();
    const r = Math.min(sx, sz) / 2;
    const ex = sx / 2 / r, ez = sz / 2 / r;
    const half = Math.max(0, sy / 2 - r);
    const rows: number[][] = [];
    const profile: [number, number, number][] = [];
    for (let k = 0; k <= rings; k += 1) {
      const t = (k / rings) * (Math.PI / 2);
      profile.push([Math.sin(t) * r, -half - Math.cos(t) * r, -Math.cos(t)]);
    }
    for (let k = 0; k <= rings; k += 1) {
      const t = (k / rings) * (Math.PI / 2);
      profile.push([Math.cos(t) * r, half + Math.sin(t) * r, Math.sin(t)]);
    }
    for (let pIdx = 0; pIdx < profile.length; pIdx += 1) {
      const [pr, py, ny] = profile[pIdx]!;
      const v = pIdx / Math.max(1, profile.length - 1);
      const row: number[] = [];
      for (let i = 0; i <= radial; i += 1) {
        const u = i / radial;
        const a = u * Math.PI * 2;
        const nr = Math.sqrt(Math.max(0, 1 - ny * ny));
        const n: V3 = [(Math.cos(a) * nr) / ex, ny, (Math.sin(a) * nr) / ez];
        const l = Math.hypot(n[0], n[1], n[2]) || 1;
        row.push(m.vertex([Math.cos(a) * pr * ex, py, Math.sin(a) * pr * ez], [n[0] / l, n[1] / l, n[2] / l], [u, v]));
      }
      rows.push(row);
    }
    for (let j = 0; j < rows.length - 1; j += 1) {
      for (let i = 0; i < radial; i += 1) {
        const a = rows[j]![i]!, b = rows[j]![i + 1]!, c = rows[j + 1]![i + 1]!, d = rows[j + 1]![i]!;
        if (m.positions[a]![0] !== 0 || m.positions[a]![2] !== 0 || m.positions[b]![0] !== 0) m.tri(a, b, c);
        if (m.positions[c]![0] !== 0 || m.positions[c]![2] !== 0 || m.positions[d]![0] !== 0) m.tri(a, c, d);
      }
    }
    return m.build();
  });
}

export function unitTorus(tube: number, radial = 32, tubular = 8): AuraCustomGeometrySpec {
  return cached(`torus|${tube}|${radial}|${tubular}`, () => {
    const m = new MeshBuilder();
    const R = 0.43;
    const grid: number[][] = [];
    for (let i = 0; i <= radial; i += 1) {
      const uNorm = i / radial;
      const u = uNorm * Math.PI * 2;
      const row: number[] = [];
      for (let j = 0; j <= tubular; j += 1) {
        const vNorm = j / tubular;
        const v = vNorm * Math.PI * 2;
        const n: V3 = [Math.cos(v) * Math.cos(u), Math.cos(v) * Math.sin(u), Math.sin(v)];
        row.push(m.vertex([(R + tube * Math.cos(v)) * Math.cos(u), (R + tube * Math.cos(v)) * Math.sin(u), tube * Math.sin(v)], n, [uNorm, vNorm]));
      }
      grid.push(row);
    }
    for (let i = 0; i < radial; i += 1) for (let j = 0; j < tubular; j += 1) m.quad(grid[i]![j]!, grid[i + 1]![j]!, grid[i + 1]![j + 1]!, grid[i]![j + 1]!);
    return m.build();
  });
}

/** Gable-roof prism: 1 x 1 footprint centred, eaves at y = 0, ridge along X at y = 1. Flat-shaded. */
export function unitRoof(): AuraCustomGeometrySpec {
  return cached("roof", () => {
    const m = new MeshBuilder();
    const slopeN: V3 = [0, 0.5 / Math.hypot(0.5, 1), 1 / Math.hypot(0.5, 1)];
    for (const s of [1, -1]) {
      const n: V3 = [0, slopeN[1], slopeN[2] * s];
      m.quad(m.vertex([-0.5, 0, 0.5 * s], n, [0, 0]), m.vertex([0.5, 0, 0.5 * s], n, [1, 0]), m.vertex([0.5, 1, 0], n, [1, 1]), m.vertex([-0.5, 1, 0], n, [0, 1]));
    }
    for (const s of [1, -1]) {
      const n: V3 = [s, 0, 0];
      m.tri(m.vertex([0.5 * s, 0, -0.5], n, [0, 0]), m.vertex([0.5 * s, 0, 0.5], n, [1, 0]), m.vertex([0.5 * s, 1, 0], n, [0.5, 1]));
    }
    const d: V3 = [0, -1, 0];
    m.quad(m.vertex([-0.5, 0, -0.5], d, [0, 0]), m.vertex([0.5, 0, -0.5], d, [1, 0]), m.vertex([0.5, 0, 0.5], d, [1, 1]), m.vertex([-0.5, 0, 0.5], d, [0, 1]));
    return m.build();
  });
}

/** Box-projected fallback UVs when a custom spec lacks a UV stream (keeps mergeStatic streams uniform). */
function fallbackPlanarUvs(positions: unknown, normals: unknown): Float32Array {
  const flatPos = Array.isArray(positions) && Array.isArray(positions[0])
    ? (positions as V3[]).flat()
    : Array.from(positions as ArrayLike<number>);
  const flatNorm = Array.isArray(normals) && Array.isArray(normals[0])
    ? (normals as V3[]).flat()
    : Array.from(normals as ArrayLike<number>);
  const count = Math.floor(flatPos.length / 3);
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const x = flatPos[i * 3] ?? 0, y = flatPos[i * 3 + 1] ?? 0, z = flatPos[i * 3 + 2] ?? 0;
    const nx = Math.abs(flatNorm[i * 3] ?? 0), ny = Math.abs(flatNorm[i * 3 + 1] ?? 1), nz = Math.abs(flatNorm[i * 3 + 2] ?? 0);
    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x * 0.25;
      uvs[i * 2 + 1] = z * 0.25;
    } else if (nx >= nz) {
      uvs[i * 2] = z * 0.25;
      uvs[i * 2 + 1] = y * 0.25;
    } else {
      uvs[i * 2] = x * 0.25;
      uvs[i * 2 + 1] = y * 0.25;
    }
  }
  return uvs;
}

/** Normalize a custom spec to positions, normals, uvs and indices (compatible streams for merging + procedural textures). */
function plainGeometry(spec: AuraCustomGeometrySpec): AuraCustomGeometrySpec | null {
  const s = spec as unknown as { positions?: unknown; normals?: unknown; uvs?: unknown; indices?: unknown };
  if (!s.positions || !s.normals || !s.indices) return null;
  const uvs = s.uvs ?? fallbackPlanarUvs(s.positions, s.normals);
  return geometry.define({ positions: s.positions as never, normals: s.normals as never, uvs: uvs as never, indices: s.indices as never });
}

const SMALL_TRIM = /glass|lamp|light|paint|window|door|stripe|letter|sign|rubber|band|chimney|interior/i;

interface NodeJson {
  readonly kind?: string;
  readonly primitive?: string;
  readonly name?: string;
  readonly position?: V3;
  readonly rotation?: V3;
  readonly scale?: number | V3;
  readonly material?: AuraMaterialSpec;
  readonly params?: Record<string, number | boolean | undefined>;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly geometry?: AuraCustomGeometrySpec;
  readonly runtime?: unknown;
  readonly text3D?: unknown;
  readonly instances?: unknown;
  readonly children?: unknown;
  readonly lookAt?: unknown;
  readonly pivot?: unknown;
  readonly quaternion?: unknown;
  readonly rotationOrder?: unknown;
  readonly lod?: unknown;
}

function geometryFor(node: NodeJson): AuraCustomGeometrySpec | null {
  const p = node.params ?? {};
  switch (node.primitive) {
    case "capsule": {
      const sc = node.scale === undefined ? [1, 1, 1] : typeof node.scale === "number" ? [node.scale, node.scale, node.scale] : node.scale;
      return sizedCapsule(Math.abs(sc[0]!), Math.abs(sc[1]!), Math.abs(sc[2]!));
    }
    case "box":
      return unitBox();
    case "cylinder":
      return unitCylinder(Math.min(24, Math.max(6, Number(p.radialSegments ?? 16))), Number(p.radiusTop ?? 0.5), Number(p.radiusBottom ?? 0.5), p.openEnded !== true);
    case "cone":
      return unitCylinder(Math.min(24, Math.max(6, Number(p.radialSegments ?? 16))), 0, Number(p.radius ?? 1), p.openEnded !== true);
    case "sphere":
      return unitSphere();
    case "torus":
      return unitTorus(Number(p.tube ?? 0.045), Math.min(48, Number(p.radialSegments ?? 32)), Math.min(10, Number(p.tubularSegments ?? 8)));
    case "custom":
      return node.geometry ? plainGeometry(node.geometry) : null;
    default:
      return null;
  }
}

function bakeable(node: NodeJson): boolean {
  return node.kind === "primitive" && !node.runtime && !node.text3D && !node.instances && !node.children && !node.lookAt && !node.pivot && !node.quaternion && !node.rotationOrder && !node.lod;
}

/**
 * Bake static primitive nodes into one merged node per (material, shadow)
 * pair; unbakeable nodes pass through untouched. `name` prefixes the merged
 * node names.
 */
export function bakeStatic(name: string, nodes: readonly AuraNodeInput[]): AuraNodeInput[] {
  const passthrough: AuraNodeInput[] = [];
  const parts: (AuraStaticPart & { key: string })[] = [];
  const keyInfo = new Map<string, { material: AuraMaterialSpec; castShadow: boolean; receiveShadow: boolean; label: string }>();
  const materialIds = new Map<string, number>();
  for (const input of nodes) {
    const json = (typeof (input as { toJSON?: () => unknown }).toJSON === "function" ? (input as { toJSON: () => unknown }).toJSON() : input) as NodeJson;
    const g = bakeable(json) && json.material ? geometryFor(json) : null;
    if (!g || !json.material) {
      passthrough.push(input);
      continue;
    }
    const matKey = JSON.stringify(json.material);
    let id = materialIds.get(matKey);
    if (id === undefined) {
      id = materialIds.size;
      materialIds.set(matKey, id);
    }
    // Small trim (glass, lamps, paint, doors, stripes) never casts: its
    // shadow is sub-texel at chase range and each caster is a draw per cascade.
    const castShadow = json.castShadow !== false && !SMALL_TRIM.test((json.material as { name?: string }).name ?? "");
    const receiveShadow = json.receiveShadow !== false;
    const key = `${id}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}`;
    if (!keyInfo.has(key)) {
      const label = (json.material as { name?: string }).name ?? `material-${id}`;
      keyInfo.set(key, { material: json.material, castShadow, receiveShadow, label });
    }
    parts.push({ key, geometry: g, position: json.position ?? [0, 0, 0], rotation: json.rotation ?? [0, 0, 0], scale: json.primitive === "capsule" ? 1 : json.scale ?? 1 });
  }
  const merged = mergeStaticByKey(parts);
  const out: AuraNodeInput[] = [];
  for (const [key, spec] of merged) {
    const info = keyInfo.get(key)!;
    const withTangents = spec.uvs ? { ...spec, tangents: geometry.computeTangents(spec) } : spec;
    out.push(geometry.custom(withTangents, { name: `${name}-${info.label.replace(/\s+/g, "-")}`, material: info.material, castShadow: info.castShadow, receiveShadow: info.receiveShadow }));
  }
  return [...out, ...passthrough];
}
