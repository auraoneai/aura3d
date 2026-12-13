// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraColor, AuraPrimitiveNode, AuraVec3 } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { primitives } from "./primitives.js";
import { material } from "./material.js";
import { geometry } from "./geometry.js";

/** Options of `shadows.planar(...)`. */
export interface AuraPlanarShadowOptions {
  readonly name?: string;
  /** Caster triangles: flat `x, y, z` positions and optional indices (three per triangle; omitted means in order). */
  readonly caster: { readonly positions: ArrayLike<number>; readonly indices?: ArrayLike<number> };
  /** Column-major 4x4 world matrix of the caster. Default identity. */
  readonly matrix?: ArrayLike<number>;
  /** Receiving plane: a point on it and its normal (the side the shadow is drawn on). Default the y = 0 floor. */
  readonly plane?: { readonly point?: AuraVec3; readonly normal?: AuraVec3 };
  /** Point light position, or the direction a directional light travels. */
  readonly light: { readonly position: AuraVec3 } | { readonly direction: AuraVec3 };
  readonly color?: AuraColor;
  /** Shadow opacity, 0..1. Default 0.5. Overlapping faces darken once (stencil union). */
  readonly opacity?: number;
  /** Lift above the plane along its normal, in world units. Default 0.002. */
  readonly offset?: number;
}

function planarInvalid(message: string): never {
  throw new RangeError(`shadows.planar: ${message}`);
}

/**
 * Project caster triangles onto a plane from a point or directional light (three's `ShadowMesh` matrix). Returns
 * positions lifted by `offset` along the plane normal and triangles wound to face the normal; edge-on triangles drop.
 */
export function projectPlanarShadow(options: AuraPlanarShadowOptions): { readonly positions: Float32Array; readonly indices: Uint32Array } {
  const source = options.caster?.positions;
  if (!source || source.length % 3 !== 0 || source.length === 0) planarInvalid("caster.positions must hold x, y, z triples");
  const count = source.length / 3;
  const order = options.caster.indices ?? Array.from({ length: count }, (_, index) => index);
  if (order.length % 3 !== 0) planarInvalid("caster.indices must hold three indices per triangle");
  const m = options.matrix ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  if (m.length !== 16) planarInvalid("matrix must have 16 numbers");
  const rawNormal = options.plane?.normal ?? [0, 1, 0];
  const length = Math.hypot(rawNormal[0], rawNormal[1], rawNormal[2]);
  if (!(length > 0)) planarInvalid("plane.normal must be non-zero");
  const n = [rawNormal[0] / length, rawNormal[1] / length, rawNormal[2] / length] as const;
  const point = options.plane?.point ?? [0, 0, 0];
  const d = -(n[0] * point[0] + n[1] * point[1] + n[2] * point[2]);
  const offset = options.offset ?? 0.002;
  const light = "position" in options.light
    ? [...options.light.position, 1] as const
    : [-options.light.direction[0], -options.light.direction[1], -options.light.direction[2], 0] as const;
  if (![...light, ...n, d, offset, ...Array.from(m)].every(Number.isFinite)) planarInvalid("every number must be finite");
  const lightDot = n[0] * light[0] + n[1] * light[1] + n[2] * light[2] + d * light[3];
  if (!(lightDot > 0)) planarInvalid("the light must be on the normal side of the plane (and not parallel to it)");
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    const x = source[index * 3]!, y = source[index * 3 + 1]!, z = source[index * 3 + 2]!;
    const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
    const s = n[0] * wx + n[1] * wy + n[2] * wz + d;
    const w = lightDot - light[3] * s;
    if (!(w > 1e-9 * Math.max(1, lightDot))) planarInvalid(`caster vertex ${index} is at or beyond the light`);
    positions.set([
      (lightDot * wx - light[0] * s) / w + n[0] * offset,
      (lightDot * wy - light[1] * s) / w + n[1] * offset,
      (lightDot * wz - light[2] * s) / w + n[2] * offset
    ], index * 3);
  }
  const indices: number[] = [];
  for (let t = 0; t < order.length; t += 3) {
    const a = order[t]!, b = order[t + 1]!, c = order[t + 2]!;
    if (![a, b, c].every((i) => Number.isInteger(i) && i >= 0 && i < count)) planarInvalid(`triangle ${t / 3} has an index out of range`);
    const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!, az = positions[a * 3 + 2]!;
    const e1 = [positions[b * 3]! - ax, positions[b * 3 + 1]! - ay, positions[b * 3 + 2]! - az];
    const e2 = [positions[c * 3]! - ax, positions[c * 3 + 1]! - ay, positions[c * 3 + 2]! - az];
    const facing = n[0] * (e1[1]! * e2[2]! - e1[2]! * e2[1]!) + n[1] * (e1[2]! * e2[0]! - e1[0]! * e2[2]!) + n[2] * (e1[0]! * e2[1]! - e1[1]! * e2[0]!);
    if (Math.abs(facing) <= 1e-12) continue;
    if (facing > 0) indices.push(a, b, c); else indices.push(a, c, b);
  }
  return { positions, indices: Uint32Array.from(indices) };
}

export const shadows = {
  /** @deprecated use `decals.blobShadow` (Q-07-1 pending) / `shadows.blobShadow`. */
  contact: (options: {
    readonly name?: string;
    readonly position?: AuraVec3;
    readonly footprint?: readonly [number, number];
    readonly opacity?: number;
    readonly color?: AuraColor;
  } = {}): AuraNodeBuilder<AuraPrimitiveNode> => {
    const footprint = options.footprint ?? [1.2, 0.72];
    const pos = options.position ?? ([0, 0.002, 0] as const);
    return primitives.cylinder({
      name: options.name ?? "soft footprint contact shadow",
      material: material.pbr({
        color: options.color ?? "#02040a",
        roughness: 0.99,
        metallic: 0,
        opacity: Math.min(options.opacity ?? 0.16, 0.18)
      })
    })
      .position(pos[0], Math.min(pos[1], 0.003), pos[2])
      .scale([footprint[0], 0.0015, footprint[1]]);
  },
  /** Blob footprint shadow — the PRD-02 name for `contact` (C-10). */
  blobShadow: (options: {
    readonly name?: string;
    readonly position?: AuraVec3;
    readonly footprint?: readonly [number, number];
    readonly opacity?: number;
    readonly color?: AuraColor;
  } = {}): AuraNodeBuilder<AuraPrimitiveNode> => {
    const footprint = options.footprint ?? [1.2, 0.72];
    const pos = options.position ?? ([0, 0.002, 0] as const);
    return primitives.cylinder({
      name: options.name ?? "soft footprint blob shadow",
      material: material.pbr({
        color: options.color ?? "#02040a",
        roughness: 0.99,
        metallic: 0,
        opacity: Math.min(options.opacity ?? 0.16, 0.18)
      })
    })
      .position(pos[0], Math.min(pos[1], 0.003), pos[2])
      .scale([footprint[0], 0.0015, footprint[1]]);
  },
  /**
   * r187 parity: three's `ShadowMesh`. The caster's triangles flattened onto any plane from a point or
   * directional light and drawn as one translucent mesh. A stencil test lets each pixel darken once, so
   * overlapping faces read as a single shadow and holes in the caster stay clear. Rebuild it when the caster,
   * plane or light moves.
   *
   * @example
   * import { shadows } from "@aura3d/engine";
   *
   * const quad = { positions: [-1, 2, -1, 1, 2, -1, 1, 2, 1, -1, 2, 1], indices: [0, 2, 1, 0, 3, 2] };
   * shadows.planar({ caster: quad, light: { position: [0, 6, 0] }, opacity: 0.6 });
   */
  planar: (options: AuraPlanarShadowOptions): AuraNodeBuilder<AuraPrimitiveNode> => {
    const opacity = options.opacity ?? 0.5;
    if (!(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1)) planarInvalid("opacity must be in [0, 1]");
    const projected = projectPlanarShadow(options);
    return geometry.custom({ kind: "aura-custom-geometry", positions: projected.positions, indices: projected.indices }, {
      name: options.name ?? "planar shadow",
      castShadow: false,
      receiveShadow: false,
      material: material.basic({
        color: options.color ?? "#000000",
        opacity,
        transparent: true,
        depthWrite: false,
        stencil: { func: "equal", ref: 0, zPass: "increment" }
      })
    });
  }
} as const;

