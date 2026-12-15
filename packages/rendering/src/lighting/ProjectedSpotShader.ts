/**
 * Standalone GLSL ES 3.00 helper for one admitted projected spot image.
 *
 * The caller selects the matching packed direct-light slot and passes the
 * world-space point minus light position, the light's forward direction, its
 * outer half-angle in radians, and the authored image transform. Multiply the
 * returned linear RGB by that light's radiance; shadow, cone, range and BRDF
 * terms remain independent. A disabled or unselected light must bypass this
 * helper rather than using its black outside-projection result.
 *
 * The bound 2D texture must expose top-left-oriented source rows at v=0 and
 * return linear RGB (sRGB storage is decoded by the texture unit). Alpha is
 * ignored. Clamp-to-edge, linear filtering and a complete base level are
 * required. Explicit LOD zero is defined in divergent light/border control
 * flow and avoids requiring a mip chain; minification can alias. This helper
 * is not registered with a renderer or a public material on its own.
 */
export const PROJECTED_SPOT_GLSL = /* glsl */ `
bool a3dProjectedSpotFinite(float value) {
  return !isnan(value) && !isinf(value);
}

// Returns false behind the emitter, for invalid input, or outside the image.
// UV border coordinates themselves are included; the sampler clamps there.
bool a3dProjectedSpotUV(vec3 lightToPoint, vec3 lightForward, float spotAngle,
                        vec2 offset, vec2 scale, float rotation, out vec2 uv) {
  uv = vec2(0.0);
  if (!a3dProjectedSpotFinite(lightToPoint.x) || !a3dProjectedSpotFinite(lightToPoint.y) ||
      !a3dProjectedSpotFinite(lightToPoint.z) || !a3dProjectedSpotFinite(lightForward.x) ||
      !a3dProjectedSpotFinite(lightForward.y) || !a3dProjectedSpotFinite(lightForward.z) ||
      !a3dProjectedSpotFinite(spotAngle) || !a3dProjectedSpotFinite(offset.x) ||
      !a3dProjectedSpotFinite(offset.y) || !a3dProjectedSpotFinite(scale.x) ||
      !a3dProjectedSpotFinite(scale.y) || !a3dProjectedSpotFinite(rotation)) return false;
  if (!(spotAngle > 0.0) || !(spotAngle < 1.5707963267948966) || scale.x == 0.0 || scale.y == 0.0) return false;

  // Scaling before normalization avoids overflowing when components are large.
  float forwardScale = max(max(abs(lightForward.x), abs(lightForward.y)), abs(lightForward.z));
  float deltaScale = max(max(abs(lightToPoint.x), abs(lightToPoint.y)), abs(lightToPoint.z));
  if (!(forwardScale > 0.0) || !(deltaScale > 0.0)) return false;
  float fx = lightForward.x / forwardScale;
  float fy = lightForward.y / forwardScale;
  float fz = lightForward.z / forwardScale;
  float forwardLength = sqrt(fx * fx + fy * fy + fz * fz);
  if (!(forwardLength > 0.0)) return false;
  fx /= forwardLength;
  fy /= forwardLength;
  fz /= forwardLength;

  // right = normalize(cross(forward, reference)); use +Z at either pole.
  float rx = abs(fy) < 0.99 ? -fz : fy;
  float ry = abs(fy) < 0.99 ? 0.0 : -fx;
  float rz = abs(fy) < 0.99 ? fx : 0.0;
  float rightLength = sqrt(rx * rx + ry * ry + rz * rz);
  if (!(rightLength > 0.0)) return false;
  rx /= rightLength;
  ry /= rightLength;
  rz /= rightLength;
  float ux = ry * fz - rz * fy;
  float uy = rz * fx - rx * fz;
  float uz = rx * fy - ry * fx;

  float dx = lightToPoint.x / deltaScale;
  float dy = lightToPoint.y / deltaScale;
  float dz = lightToPoint.z / deltaScale;
  float z = dx * fx + dy * fy + dz * fz;
  if (!(z > 0.0)) return false;
  float width = 2.0 * tan(spotAngle) * z;
  if (!(width > 0.0) || !a3dProjectedSpotFinite(width)) return false;
  float qx = (dx * rx + dy * ry + dz * rz) / width;
  // Top-left image origin: world-space up moves toward decreasing v.
  float qy = -(dx * ux + dy * uy + dz * uz) / width;
  float c = cos(rotation);
  float s = sin(rotation);
  // Aura's image contract rotates around the center, then scales, then offsets.
  float u = 0.5 + (c * qx - s * qy) * scale.x + offset.x;
  float v = 0.5 + (s * qx + c * qy) * scale.y + offset.y;
  if (!a3dProjectedSpotFinite(u) || !a3dProjectedSpotFinite(v)) return false;
  uv = vec2(u, v);
  return u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0;
}

vec3 a3dProjectedSpotImage(highp sampler2D source, vec3 lightToPoint, vec3 lightForward,
                           float spotAngle, vec2 offset, vec2 scale, float rotation) {
  vec2 uv;
  if (!a3dProjectedSpotUV(lightToPoint, lightForward, spotAngle, offset, scale, rotation, uv)) return vec3(0.0);
  return textureLod(source, uv, 0.0).rgb;
}
`;

/** Statically named samplers keep divergent branches legal in GLSL ES 3.00. */
export function projectorSuffixes(features: Readonly<Record<string, unknown>>): string[] {
  const enabled = features["a3d.projectedSpot"];
  const count = features["a3d.projectedSpotCount"] ?? 1;
  if (enabled === undefined && features["a3d.projectedSpotCount"] === undefined) return [];
  if (enabled !== true || typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 8) {
    throw new Error("GENERATED_PROJECTED_SPOT_UNSUPPORTED");
  }
  return Array.from({ length: count }, (_, i) => i === 0 ? "" : String(i));
}

export function projectorDeclarationsGLSL(suffixes: readonly string[]): string {
  return suffixes.map((suffix) => `
uniform float u_projectedSpotEnabled${suffix};
uniform float u_projectedSpotIndex${suffix};
uniform highp sampler2D u_projectedSpotMap${suffix};
uniform vec2 u_projectedSpotOffset${suffix};
uniform vec2 u_projectedSpotScale${suffix};
uniform float u_projectedSpotRotation${suffix};`).join("\n");
}

export function projectorEvaluationGLSL(suffixes: readonly string[], index: string, position: string,
  direction: string, spot: string, world: string, target: string): string {
  return suffixes.map((suffix) => `
    if (u_projectedSpotEnabled${suffix} > 0.5 && ${index} == int(u_projectedSpotIndex${suffix}) && ${direction}.w > 1.5 && ${direction}.w < 2.5) {
      ${target} *= a3dProjectedSpotImage(u_projectedSpotMap${suffix}, ${world} - ${position}.xyz, ${direction}.xyz, ${spot}.x, u_projectedSpotOffset${suffix}, u_projectedSpotScale${suffix}, u_projectedSpotRotation${suffix});
    }`).join("\n");
}

export const PROJECTED_SPOT_WGSL = /* wgsl */ `
fn a3dProjectedSpotImage(source: texture_2d<f32>, linearSampler: sampler, delta: vec3f,
                         axis: vec3f, angle: f32, offsetScale: vec4f, rotation: f32) -> vec3f {
  let forward = normalize(axis);
  let reference = select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), abs(forward.y) < 0.99);
  let right = normalize(cross(forward, reference));
  let up = cross(right, forward);
  let z = dot(delta, forward);
  if (!(z > 0.0)) { return vec3f(0.0); }
  let q = vec2f(dot(delta, right), -dot(delta, up)) / (2.0 * tan(angle) * z);
  let c = cos(rotation);
  let s = sin(rotation);
  let uv = vec2f(0.5) + vec2f(c * q.x - s * q.y, s * q.x + c * q.y) * offsetScale.zw + offsetScale.xy;
  if (!all(uv >= vec2f(0.0)) || !all(uv <= vec2f(1.0))) { return vec3f(0.0); }
  return textureSampleLevel(source, linearSampler, uv, 0.0).rgb;
}
`;
