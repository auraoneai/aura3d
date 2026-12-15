type Vector3 = readonly [number, number, number];
/** Column-major affine UV matrix, including shear. */
export type AuraTextureMatrix = readonly [number, number, 0, number, number, 0, number, number, 1];

export type AuraTextureMapping = { readonly mode: "uv" } | {
  readonly mode: "reflection" | "refraction";
  /** The cube atlas uses +X, +Y, +Z in the first row and -X, -Y, -Z in the second. */
  readonly projection: "equirectangular" | "cube-uv";
  /** Right-handed rotation around world Y in radians. */
  readonly orientation?: number;
  /** Incident / transmitted index of refraction. */
  readonly refractionRatio?: number;
};

export function textureMapping(mapping: AuraTextureMapping): AuraTextureMapping {
  if (mapping.mode === "uv") return Object.freeze({ mode: "uv" });
  if ((mapping.mode !== "reflection" && mapping.mode !== "refraction") ||
      !["equirectangular", "cube-uv"].includes(mapping.projection) ||
      !Number.isFinite(mapping.orientation ?? 0) || !Number.isFinite(mapping.refractionRatio ?? 0.98) ||
      (mapping.refractionRatio ?? 0.98) <= 0) throw new RangeError("Invalid texture mapping");
  return Object.freeze({ ...mapping });
}

function unit(v: Vector3): Vector3 {
  const length = Math.hypot(...v);
  if (!Number.isFinite(length) || !length) throw new RangeError("Texture direction requires a nonzero finite vector");
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** Sample coordinates for a ray pointing from the eye to the surface. Total internal reflection reflects. */
export function textureMappingUV(mapping: AuraTextureMapping, uv: readonly [number, number], incident: Vector3, normal: Vector3): readonly [number, number] {
  if (mapping.mode === "uv") return uv;
  textureMapping(mapping);
  const i = unit(incident), n = unit(normal);
  const dot = i[0]*n[0] + i[1]*n[1] + i[2]*n[2];
  const eta = mapping.refractionRatio ?? 0.98;
  const k = 1 - eta*eta*(1-dot*dot);
  const transmit = mapping.mode === "refraction" && k >= 0;
  const a = transmit ? eta : 1, b = transmit ? eta*dot + Math.sqrt(k) : 2*dot;
  const [dx, y, dz] = unit([a*i[0]-b*n[0], a*i[1]-b*n[1], a*i[2]-b*n[2]]);
  const c = Math.cos(mapping.orientation ?? 0), s = Math.sin(mapping.orientation ?? 0);
  const x = c*dx+s*dz, z = c*dz-s*dx;
  if (mapping.projection === "equirectangular") {
    const longitude = x*x + z*z < 1e-12 ? 0 : Math.atan2(z, x);
    return [0.5 + longitude/(2*Math.PI), 0.5 + Math.asin(Math.max(-1, Math.min(1, y)))/Math.PI];
  }
  const major = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  const axis = Math.abs(x) === major ? 0 : Math.abs(y) === major ? 1 : 2;
  const sign = (axis === 0 ? x : axis === 1 ? y : z) > 0 ? 1 : -1;
  const u = axis === 0 ? -sign*z : axis === 1 ? x : sign*x;
  const v = axis === 1 ? sign*z : -y;
  return [(axis + 0.5 + 0.5*u/major)/3, ((sign < 0 ? 1 : 0) + 0.5 + 0.5*v/major)/2];
}
