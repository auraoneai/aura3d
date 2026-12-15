import { defineAuraDynamicGeometry, normalizeGeometryAttributes } from "../RootGeometry.js";
import { material } from "./material.js";
import { primitive } from "./primitives.js";
import type { AuraColor, AuraDynamicGeometrySpec, AuraPrimitiveNode, AuraVec3 } from "./types.js";
import type { AuraNodeBuilder } from "./builder.js";

export interface AuraPlanarProjection extends Pick<AuraDynamicGeometrySpec, "positions" | "indices"> {
  /** Column-major affine caster-to-world transform. Defaults to identity. */
  readonly matrix?: ArrayLike<number>;
  /** World-space receiver. The normal points toward the caster. */
  readonly plane: { readonly point: AuraVec3; readonly normal: AuraVec3 };
  /** Direction is the direction of light travel, in world space. */
  readonly light: { readonly kind: "directional"; readonly direction: AuraVec3 }
    | { readonly kind: "point"; readonly position: AuraVec3 };
  /** Maximum distance from any caster vertex to its projected point. Default 10,000 world units. */
  readonly maxProjectionDistance?: number;
}

export interface AuraPlanarShadowOptions extends AuraPlanarProjection {
  readonly name?: string;
  readonly color?: AuraColor;
  readonly opacity?: number;
  readonly renderOrder?: number;
  /** Reserve one initially clear stencil bit. Shadows sharing it form a single union. Default 0x80. */
  readonly stencilBit?: number;
}

function checkVector(v: AuraVec3, label: string): void {
  if (v?.length !== 3 || !v.every(Number.isFinite)) throw new RangeError(`shadows.planar: invalid ${label}`);
}

function unit(v: AuraVec3, label: string): AuraVec3 {
  checkVector(v, label);
  const length = Math.hypot(...v);
  if (!Number.isFinite(length) || length < 1e-12) throw new RangeError(`shadows.planar: invalid ${label} length`);
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Reproject a moved caster with handle.setGeometry(shadows.planarGeometry({ ...caster, matrix })). */
export function planarGeometry(options: AuraPlanarProjection): {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices?: Uint16Array | Uint32Array;
} {
  const { matrix: m, light, plane, maxProjectionDistance: limit = 10_000 } = options;
  if (m !== undefined && (m.length !== 16 || !Array.from(m).every(Number.isFinite)
    || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1)) {
    throw new RangeError("shadows.planar: expected a finite affine matrix");
  }
  if (!Number.isFinite(limit) || limit <= 0) throw new RangeError("shadows.planar: invalid maxProjectionDistance");
  checkVector(plane.point, "plane point");
  const n = unit(plane.normal, "plane normal");
  const direction = light.kind === "directional" ? unit(light.direction, "light direction") : undefined;
  if (light.kind === "point") checkVector(light.position, "point light");
  else if (!direction) throw new RangeError("shadows.planar: invalid light kind");
  const { positions: p, indices } = normalizeGeometryAttributes({ positions: options.positions, indices: options.indices });
  if (p.length < 9 || (indices?.length || p.length / 3) % 3 !== 0) {
    throw new RangeError("shadows.planar: expected complete triangles");
  }
  const positions = new Float32Array(p.length);
  const normals = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const a = p[i]!, b = p[i + 1]!, c = p[i + 2]!;
    const x = m ? m[0]! * a + m[4]! * b + m[8]! * c + m[12]! : a;
    const y = m ? m[1]! * a + m[5]! * b + m[9]! * c + m[13]! : b;
    const z = m ? m[2]! * a + m[6]! * b + m[10]! * c + m[14]! : c;
    const height = n[0] * (x - plane.point[0]) + n[1] * (y - plane.point[1]) + n[2] * (z - plane.point[2]);
    const ray = light.kind === "point"
      ? unit([x - light.position[0], y - light.position[1], z - light.position[2]], "point light ray")
      : direction!;
    const incidence = -(n[0] * ray[0] + n[1] * ray[1] + n[2] * ray[2]);
    if (height < -1e-6 || incidence < 1e-6) throw new RangeError("shadows.planar: caster must lie between light and receiver");
    const distance = height / incidence;
    if (!Number.isFinite(distance) || distance > limit) throw new RangeError("shadows.planar: exceeds maxProjectionDistance");
    positions[i] = x + ray[0] * distance;
    positions[i + 1] = y + ray[1] * distance;
    positions[i + 2] = z + ray[2] * distance;
    normals.set(n, i);
  }
  if (!positions.every(Number.isFinite)) throw new RangeError("shadows.planar: projection exceeds float32 range");
  return { positions, normals, ...(indices?.length ? { indices: indices.slice() } : {}) };
}

/** Add this world-space mesh at the scene root. Each depth-passing fragment claims its stencil bit once per frame. */
export function planarShadow(options: AuraPlanarShadowOptions): AuraNodeBuilder<AuraPrimitiveNode> {
  const bit = options.stencilBit ?? 0x80;
  if (!Number.isInteger(bit) || bit < 1 || bit > 128 || (bit & (bit - 1)) !== 0) {
    throw new RangeError("shadows.planar: stencilBit must select one of eight bits");
  }
  return primitive("custom", {
    name: options.name ?? "planar shadow",
    geometry: defineAuraDynamicGeometry(planarGeometry(options)),
    castShadow: false, receiveShadow: false, renderOrder: options.renderOrder,
    material: material.basic({
      color: options.color ?? "#000000", opacity: options.opacity ?? 0.35, transparent: true,
      side: "double", forceSinglePass: true, depthTest: true, depthWrite: false,
      polygonOffset: { factor: -1, units: -1 },
      stencil: { func: "not-equal", ref: bit, funcMask: bit, writeMask: bit, zPass: "replace" }
    })
  });
}
