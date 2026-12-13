import { convolveSH9Irradiance, sh9Basis } from "@aura3d/rendering";
import type { AuraHelperBaseOptions } from "./helpers.js";
import { instances } from "./instances.js";
import { material } from "./material.js";
import { texture } from "./texture.js";
import type { AuraVec3 } from "./types.js";

type ProbeCoefficients = ArrayLike<number>;
interface ShadedProbeOptions extends AuraHelperBaseOptions {
  /** Sphere diameter in world units. */
  readonly size?: number;
  /** Defaults to incident radiance; preconvolved coefficients are used as-is. */
  readonly coefficientSpace?: "radiance" | "irradiance";
}

const basis = sh9Basis(1, 1, 1, []);
const basisTerms = ["1.0", "n.y", "n.z", "n.x", "n.x * n.y", "n.y * n.z", "(3.0 * n.z * n.z - 1.0)", "n.x * n.z", "(n.x * n.x - n.y * n.y)"];
const weights = basisTerms.map((term, i) => {
  const coefficient = i === 6 ? basis[i]! / 2 : i === 8 ? sh9Basis(1, 0, 0, [])[i]! : basis[i]!;
  return `(${coefficient.toFixed(6)} * ${term})`;
});
const sum = (load: (i: number) => string) => weights.map((weight, i) => `${load(i)}.rgb * ${weight}`).join(" + ");

function shadedProbes(options: ShadedProbeOptions, positions: readonly AuraVec3[], coefficients: readonly ProbeCoefficients[]) {
  const { size = 0.25, coefficientSpace = "radiance", ...transform } = options;
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("Shaded probe size must be positive and finite.");
  if (coefficientSpace !== "radiance" && coefficientSpace !== "irradiance") throw new RangeError("Invalid shaded probe coefficient space.");
  if (coefficients.length !== positions.length) throw new RangeError("Shaded probes require one SH9 coefficient set per sphere.");
  const data = new Float32Array(positions.length * 9 * 4);
  for (let row = 0; row < coefficients.length; row += 1) {
    const values = coefficients[row];
    if (values?.length !== 27) throw new RangeError("Each shaded probe requires nine RGB SH coefficients.");
    const sh = Float32Array.from(values);
    const irradiance = coefficientSpace === "radiance" ? convolveSH9Irradiance(sh) : sh;
    if (!irradiance.every(Number.isFinite)) throw new RangeError("Shaded probe coefficients must be finite.");
    for (let i = 0; i < 9; i += 1) data.set(irradiance.subarray(i * 3, i * 3 + 3), (row * 9 + i) * 4);
  }
  const atlas = texture.data({ width: 9, height: positions.length, data, format: "rgba32f", colorSpace: "linear" });
  atlas.minFilter = atlas.magFilter = "nearest";
  return instances.sphere({
    ...transform, size, transforms: positions.map((position) => ({ position })),
    frustumCulled: false, castShadow: false, receiveShadow: false,
    material: material.custom({
      uniforms: { shAtlas: { type: "texture2d", value: atlas } },
      glsl: {
        vertex: `out vec3 vNormal;
flat out int vProbe;
void main() {
  vNormal = normalMatrix * normal;
  vProbe = gl_InstanceID;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
}`,
        fragment: `in vec3 vNormal;
flat in int vProbe;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  outColor = vec4(max(vec3(0.0), ${sum((i) => `texelFetch(shAtlas, ivec2(${i}, vProbe), 0)`)}), 1.0);
}`
      },
      wgsl: {
        vertex: `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct ProbeVertex {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) @interpolate(flat) probe: i32,
};
@vertex fn vs_main(@location(0) a_position: vec3f, @location(1) a_normal: vec3f,
  @location(8) a_instanceMatrix0: vec4f, @location(9) a_instanceMatrix1: vec4f,
  @location(10) a_instanceMatrix2: vec4f, @location(11) a_instanceMatrix3: vec4f,
  @builtin(instance_index) probe: u32) -> ProbeVertex {
  let instance = mat4x4f(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * instance * vec4f(a_position, 1.0);
  return ProbeVertex(vec4f(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w),
    (aura.u_normalMatrix * vec4f(a_normal, 0.0)).xyz, i32(probe));
}`,
        fragment: `/* @aura3d-bindings */
@fragment fn fs_main(@location(0) vNormal: vec3f, @location(1) @interpolate(flat) probe: i32) -> @location(0) vec4f {
  let n = normalize(vNormal);
  return vec4f(max(vec3f(0.0), ${sum((i) => `textureLoad(u_shAtlasTexture, vec2i(${i}, probe), 0)`)}), 1.0);
}`
      }
    })
  });
}

/** Visualize the full SH9 irradiance on a sphere; coefficients are in world axes. */
export function probeShaded(options: ShadedProbeOptions & { readonly coefficients: ProbeCoefficients }) {
  const { coefficients, ...rest } = options;
  return shadedProbes(rest, [[0, 0, 0]], [coefficients]);
}

/** X-major, then Y, then Z; all probes share one instanced sphere. */
export function probeGridShaded(options: ShadedProbeOptions & {
  readonly min: AuraVec3;
  readonly max: AuraVec3;
  readonly divisions: readonly [number, number, number];
  readonly coefficients: readonly ProbeCoefficients[];
}) {
  const { min, max, divisions, coefficients, ...rest } = options;
  const [nx, ny, nz] = divisions;
  if (![nx, ny, nz].every((n) => Number.isSafeInteger(n) && n > 0) || nx * ny * nz > 4096) {
    throw new RangeError("Shaded probe grid requires positive integer divisions with at most 4096 probes.");
  }
  if (![0, 1, 2].every((i) => Number.isFinite(min[i]) && Number.isFinite(max[i]) && min[i]! <= max[i]!)) {
    throw new RangeError("Shaded probe grid requires finite, ordered bounds.");
  }
  const at = (axis: number, i: number) => min[axis]! + (max[axis]! - min[axis]!) * (divisions[axis] === 1 ? 0.5 : i / (divisions[axis]! - 1));
  const positions: AuraVec3[] = [];
  for (let x = 0; x < nx; x += 1) for (let y = 0; y < ny; y += 1) for (let z = 0; z < nz; z += 1) {
    positions.push([at(0, x), at(1, y), at(2, z)]);
  }
  return shadedProbes(rest, positions, coefficients);
}
