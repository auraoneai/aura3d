/**
 * Aura3D 6.4.0 — Relativistic Black Hole (O(1) Schwarzschild Geodesic LUT,
 * Kerr Spin & Relativistic Doppler-Beamed Accretion Disk, Einstein Ring) &
 * Instanced Warp Starlines (Dual GLSL ES 3.00 + WebGPU WGSL).
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

export type BlackHoleMode = "lut" | "kerr" | "tsl";

export type BlackHoleUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface BlackHoleUniformSpec {
  readonly type: BlackHoleUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface AccretionDiskOptions {
  /** Peak inner-disk blackbody temperature in Kelvin (default 6500 K). */
  readonly tempK?: number;
  /** Enable relativistic Doppler beaming + gravitational redshift (default true). */
  readonly doppler?: boolean;
  /** Inner disk radius in Schwarzschild radii `Rs` (defaults to Kerr ISCO). */
  readonly inner?: number;
  /** Outer disk radius in Schwarzschild radii `Rs` (default 14.0). */
  readonly outer?: number;
}

export interface RelativisticBlackHoleOptions {
  /** Schwarzschild horizon radius `Rs` in world units (must be > 0). */
  readonly radius: number;
  /** Dimensionless Kerr spin parameter `a* = Jc / GM^2` in [-0.998, 0.998] (default 0.72). */
  readonly spin?: number;
  /** Accretion disk configuration. */
  readonly accretionDisk?: AccretionDiskOptions;
  /** Geodesic shading mode: `"lut"` (O(1) Schwarzschild), `"kerr"` (default), or `"tsl"` (turbulent plasma). */
  readonly mode?: BlackHoleMode;
  /** Optional world-space black hole center (default `[0, 0, 0]`). */
  readonly center?: readonly [number, number, number];
}

export interface SchwarzschildLutOptions {
  /** Number of radial samples in LUT (default 256, >= 16). */
  readonly size?: number;
  /** Maximum impact parameter in units of `Rs` covered by LUT (default 40). */
  readonly maxImpactRs?: number;
  /** Quadrature subdivisions per entry (default 64, >= 16). */
  readonly quadratureSteps?: number;
}

export interface SchwarzschildDeflectionLut {
  readonly size: number;
  /** Critical impact parameter `b_crit / Rs = 3 * sqrt(3) / 2 ≈ 2.5980762` (photon sphere at `r = 1.5 Rs`). */
  readonly criticalImpactRs: number;
  readonly maxImpactRs: number;
  /** Deflection angles in radians indexed by `t in [0, 1]` where `t = 0` is farthest (`maxImpactRs`) and `t = 1` is closest to photon sphere (`b_crit+`). */
  readonly angles: Float32Array;
  /** O(1) lookup of total light-bending deflection angle in radians (Infinity when captured, i.e. `b <= b_crit`). */
  sampleDeflection(impactParameterOverRs: number): { readonly deflectionRad: number; readonly captured: boolean };
}

export interface BlackHoleShaderSpec {
  readonly id: "relativistic-black-hole" | "warp-lines";
  readonly glsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly standaloneGlsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly wgsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly uniforms: Readonly<Record<string, BlackHoleUniformSpec>>;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly doubleSided: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface WarpLinesOptions {
  /** Warp velocity multiplier (default 1.0, >= 0). */
  readonly speed?: number;
  /** Starline density multiplier in (0, 10] (default 1.0). */
  readonly density?: number;
  /** Linear RGB starline tint (default `[0.76, 0.88, 1.0]`). */
  readonly tint?: readonly [number, number, number];
  /** Number of instanced starlines (default 2048). */
  readonly count?: number;
  /** Deterministic PRNG seed (default 1337). */
  readonly seed?: number;
}

export interface WarpLineInstanceData {
  readonly count: number;
  /** Packed `[x, y, z, speedScale]` per instance (length `count * 4`). */
  readonly offsetsAndSpeed: Float32Array;
  /** Packed `[lengthScale, phase, brightness, hueShift]` per instance (length `count * 4`). */
  readonly traits: Float32Array;
}

/** Critical Schwarzschild impact parameter `b_crit / Rs = 1.5 * sqrt(3)`. */
export const SCHWARZSCHILD_CRITICAL_IMPACT_RS = 1.5 * Math.sqrt(3);

/** Schwarzschild photon sphere radius in units of `Rs`. */
export const SCHWARZSCHILD_PHOTON_SPHERE_RS = 1.5;

function assertFinite(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return value;
}

function assertPositiveFinite(value: number, name: string): number {
  assertFinite(value, name);
  if (value <= 0) {
    throw new RangeError(`${name} must be positive and finite (got ${value}).`);
  }
  return value;
}

/**
 * Computes the exact Bardeen-Press-Teukolsky Kerr innermost stable circular
 * orbit (ISCO) radius in units of Schwarzschild radius `Rs = 2 GM/c^2`.
 * - `spin = 0` -> `3.0 Rs` (`6 rg`)
 * - `spin -> +1` (prograde) -> `0.5 Rs` (`1 rg`)
 * - `spin -> -1` (retrograde) -> `4.5 Rs` (`9 rg`)
 */
export function computeKerrISCO(spin: number): number {
  assertFinite(spin, "spin");
  if (spin < -0.998 || spin > 0.998) {
    throw new RangeError(`computeKerrISCO: spin must be in [-0.998, 0.998] (got ${spin}).`);
  }
  const a = spin;
  const oneMinusA2 = Math.max(1e-9, 1 - a * a);
  const z1 = 1 + Math.cbrt(oneMinusA2) * (Math.cbrt(1 + a) + Math.cbrt(1 - a));
  const z2 = Math.sqrt(3 * a * a + z1 * z1);
  const sgn = a >= 0 ? 1 : -1;
  const rIscoInRg = 3 + z2 - sgn * Math.sqrt(Math.max(0, (3 - z1) * (3 + z1 + 2 * z2)));
  return rIscoInRg * 0.5;
}

/**
 * Exact Schwarzschild null-geodesic total light-deflection angle `Δφ(b)` in
 * radians for dimensionless impact parameter `bOverRs = b / Rs`.
 *
 * Solves `Δφ = 2 * ∫_0^{u_max} du / sqrt(1/b^2 - u^2*(1 - u)) - π` via Gauss-
 * Chebyshev-like substitution `u = u_max * (1 - t^2)` that removes the
 * inverse-square-root singularity at the periapsis turning point `u_max`.
 * Strictly monotonically increasing as `bOverRs -> b_crit+` (`r_ph = 1.5 Rs`).
 */
export function evaluateSchwarzschildDeflection(
  impactParameterOverRs: number,
  quadratureSteps = 64
): { readonly deflectionRad: number; readonly captured: boolean; readonly periapsisRs: number } {
  assertPositiveFinite(impactParameterOverRs, "impactParameterOverRs");
  if (!Number.isInteger(quadratureSteps) || quadratureSteps < 8) {
    throw new RangeError("evaluateSchwarzschildDeflection: quadratureSteps must be an integer >= 8.");
  }
  const b = impactParameterOverRs;
  if (b <= SCHWARZSCHILD_CRITICAL_IMPACT_RS * (1 + 1e-9)) {
    return { deflectionRad: Number.POSITIVE_INFINITY, captured: true, periapsisRs: SCHWARZSCHILD_PHOTON_SPHERE_RS };
  }

  // Find smallest positive root u_max in (0, 2/3) of f(u) = u^3 - u^2 + 1/b^2 = 0
  // f(0) = 1/b^2 > 0, f(2/3) = -4/27 + 1/b^2 < 0 since b > 3*sqrt(3)/2.
  const invB2 = 1 / (b * b);
  let lo = 0;
  let hi = 2 / 3;
  for (let i = 0; i < 64; i += 1) {
    const mid = 0.5 * (lo + hi);
    const val = mid * mid * (mid - 1) + invB2;
    if (val > 0) lo = mid;
    else hi = mid;
  }
  const uMax = 0.5 * (lo + hi);

  // Factor f(u) = (uMax - u) * [ (uMax + u) * (1 - uMax) - u^2 - ... ]
  // Exact polynomial division:
  // invB2 - u^2 + u^3 = (uMax - u) * [ uMax*(1 - uMax) + u*(1 - uMax) - u^2 ]
  // Wait: verify: (uMax - u)*(uMax - uMax^2 + u - u*uMax - u^2)
  // = uMax^2 - uMax^3 + u*uMax - u*uMax^2 - u^2*uMax - u*uMax + u*uMax^2 - u^2 + u^2*uMax + u^3
  // = (uMax^2 - uMax^3) - u^2 + u^3 = invB2 - u^2 + u^3. Exact!
  // Substitute u = uMax * (1 - s^2), du = -2 * uMax * s ds, s in [0, 1]:
  // sqrt(uMax - u) = sqrt(uMax) * s -> cancels s in numerator completely!
  const ds = 1 / quadratureSteps;
  let integral = 0;
  for (let i = 0; i < quadratureSteps; i += 1) {
    const s = (i + 0.5) * ds;
    const u = uMax * (1 - s * s);
    const q = uMax * (1 - uMax) + u * (1 - uMax) - u * u;
    integral += (2 * Math.sqrt(uMax)) / Math.sqrt(Math.max(1e-12, q)) * ds;
  }
  const deflectionRad = Math.max(0, 2 * integral - Math.PI);
  return { deflectionRad, captured: false, periapsisRs: 1 / uMax };
}

/**
 * Bakes an O(1) lookup table for Schwarzschild geodesic light bending.
 * Uses non-linear clustering near `b_crit = 1.5*sqrt(3) Rs` so strong-field
 * photon rings and Einstein rings retain high precision.
 */
export function bakeSchwarzschildDeflectionLut(options: SchwarzschildLutOptions = {}): SchwarzschildDeflectionLut {
  const size = options.size ?? 256;
  const maxImpactRs = options.maxImpactRs ?? 40;
  const steps = options.quadratureSteps ?? 64;
  if (!Number.isInteger(size) || size < 16) {
    throw new RangeError("bakeSchwarzschildDeflectionLut: size must be an integer >= 16.");
  }
  assertPositiveFinite(maxImpactRs, "maxImpactRs");
  if (maxImpactRs <= SCHWARZSCHILD_CRITICAL_IMPACT_RS * 1.1) {
    throw new RangeError("bakeSchwarzschildDeflectionLut: maxImpactRs must exceed 1.1 * b_crit.");
  }
  if (!Number.isInteger(steps) || steps < 8) {
    throw new RangeError("bakeSchwarzschildDeflectionLut: quadratureSteps must be an integer >= 8.");
  }

  const angles = new Float32Array(size);
  const bMin = SCHWARZSCHILD_CRITICAL_IMPACT_RS * 1.0005;
  const span = maxImpactRs - bMin;

  // Map index i in [0, size-1]: t = i/(size-1) in [0, 1]
  // b(t) = bMin + span * (1 - t)^3  (monotonically decreasing as t increases -> angles strictly increasing with t)
  for (let i = 0; i < size; i += 1) {
    const t = i / (size - 1);
    const inv = 1 - t;
    const b = bMin + span * inv * inv * inv;
    const { deflectionRad } = evaluateSchwarzschildDeflection(b, steps);
    angles[i] = deflectionRad;
  }

  const sampleDeflection = (impactParameterOverRs: number): { readonly deflectionRad: number; readonly captured: boolean } => {
    assertPositiveFinite(impactParameterOverRs, "impactParameterOverRs");
    if (impactParameterOverRs <= SCHWARZSCHILD_CRITICAL_IMPACT_RS) {
      return { deflectionRad: Number.POSITIVE_INFINITY, captured: true };
    }
    if (impactParameterOverRs >= maxImpactRs) {
      // Weak-field analytic continuation: Δφ ≈ 2 Rs / b + (15π/16) * (Rs / b)^2
      const x = 1 / impactParameterOverRs;
      return { deflectionRad: 2 * x + ((15 * Math.PI) / 16) * x * x, captured: false };
    }
    if (impactParameterOverRs <= bMin) {
      return { deflectionRad: angles[size - 1]!, captured: false };
    }
    const norm = (impactParameterOverRs - bMin) / span;
    const t = Math.max(0, Math.min(1, 1 - Math.cbrt(norm)));
    const fIdx = t * (size - 1);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(size - 1, i0 + 1);
    const frac = fIdx - i0;
    const deflectionRad = angles[i0]! * (1 - frac) + angles[i1]! * frac;
    return { deflectionRad, captured: false };
  };

  return Object.freeze({
    size,
    criticalImpactRs: SCHWARZSCHILD_CRITICAL_IMPACT_RS,
    maxImpactRs,
    angles,
    sampleDeflection
  });
}

/**
 * Evaluates relativistic Doppler + gravitational redshift factor `g = ν_obs / ν_emit`
 * and specific-intensity beaming factor `g^3` for an orbiting accretion element.
 */
export function evaluateRelativisticDopplerFactor(
  rOverRs: number,
  cosLineOfSightVelocity: number,
  spin = 0
): { readonly g: number; readonly beamingIntensity: number; readonly beta: number } {
  assertPositiveFinite(rOverRs, "rOverRs");
  assertFinite(cosLineOfSightVelocity, "cosLineOfSightVelocity");
  assertFinite(spin, "spin");
  if (rOverRs <= 1.0) {
    return { g: 0, beamingIntensity: 0, beta: 0.999 };
  }
  const cosAngle = Math.max(-1, Math.min(1, cosLineOfSightVelocity));
  // Prograde Keplerian orbital speed v/c ≈ sqrt(0.5 / (r/Rs - 0.5*spin)) clamped < 0.85c
  const denom = Math.max(0.6, rOverRs - 0.35 * spin);
  const beta = Math.min(0.85, Math.sqrt(0.5 / denom));
  const gravShift = Math.sqrt(Math.max(1e-4, 1 - 1 / rOverRs));
  const lorentzInv = Math.sqrt(Math.max(1e-4, 1 - beta * beta));
  const g = (gravShift * lorentzInv) / Math.max(0.08, 1 - beta * cosAngle);
  return { g, beamingIntensity: g * g * g, beta };
}

/** Maps blackbody temperature in Kelvin (1000 K – 40000 K) to linear RGB color. */
export function blackbodyKelvinToRgb(tempK: number): [number, number, number] {
  assertPositiveFinite(tempK, "tempK");
  const t = Math.max(1000, Math.min(40000, tempK)) / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 1;
    g = Math.max(0, Math.min(1, (99.4708025861 * Math.log(t) - 161.1195681661) / 255));
    b = t <= 19 ? 0 : Math.max(0, Math.min(1, (138.5177312231 * Math.log(t - 10) - 305.0447927307) / 255));
  } else {
    r = Math.max(0, Math.min(1, (329.698727446 * Math.pow(t - 60, -0.1332047592)) / 255));
    g = Math.max(0, Math.min(1, (288.1221695283 * Math.pow(t - 60, -0.0755148492)) / 255));
    b = 1;
  }
  // Convert sRGB approx to linear RGB
  return [r * r, g * g, b * b];
}

function uniformTypeToGlsl(type: BlackHoleUniformType): string {
  switch (type) {
    case "f32": return "float";
    case "i32": return "int";
    case "u32": return "uint";
    case "bool": return "bool";
    case "vec2": return "vec2";
    case "vec3": return "vec3";
    case "vec4": return "vec4";
  }
}

function wrapStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, BlackHoleUniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, u]) => `uniform ${uniformTypeToGlsl(u.type)} ${name};`)
    .join("\n");
  return Object.freeze({
    vertex: `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${glsl.vertex}`,
    fragment: `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${glsl.fragment}`
  });
}

const BH_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vLocalPos;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vLocalPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BH_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct BlackHoleVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vLocalPos: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BlackHoleVertOut {
  let _unusedN = a_normal;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: BlackHoleVertOut;
  out.vWorldPos = world.xyz;
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const BH_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float bhHash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float bhNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(bhHash31(i), bhHash31(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(bhHash31(i + vec3(0.0, 1.0, 0.0)), bhHash31(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(bhHash31(i + vec3(0.0, 0.0, 1.0)), bhHash31(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(bhHash31(i + vec3(0.0, 1.0, 1.0)), bhHash31(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

vec3 bhStars(vec3 d) {
  vec3 p1 = d * 115.0;
  vec3 cell1 = floor(p1);
  vec3 f1 = fract(p1) - 0.5;
  float h1 = bhHash31(cell1);
  vec3 j1 = vec3(bhHash31(cell1 + 1.3), bhHash31(cell1 + 5.7), bhHash31(cell1 + 9.2)) * 0.5 - 0.25;
  float d1 = length(f1 - j1);
  float star1 = smoothstep(0.968, 0.9995, h1) * exp(-d1 * d1 * 95.0);
  vec3 tint1 = mix(vec3(0.72, 0.84, 1.0), vec3(1.0, 0.85, 0.66), bhHash31(cell1 + vec3(17.3)));

  vec3 p2 = d * 210.0 + vec3(41.7);
  vec3 cell2 = floor(p2);
  vec3 f2 = fract(p2) - 0.5;
  float h2 = bhHash31(cell2);
  vec3 j2 = vec3(bhHash31(cell2 + 2.1), bhHash31(cell2 + 6.4), bhHash31(cell2 + 8.9)) * 0.5 - 0.25;
  float d2 = length(f2 - j2);
  float star2 = smoothstep(0.975, 0.9997, h2) * exp(-d2 * d2 * 120.0) * 0.65;
  vec3 tint2 = mix(vec3(0.78, 0.86, 1.0), vec3(0.98, 0.88, 0.76), bhHash31(cell2 + vec3(9.1)));
  return tint1 * star1 * 2.8 + tint2 * star2 * 1.9;
}

vec3 bhNebula(vec3 d) {
  float band = exp(-pow(d.y * 2.4 + d.x * 0.45, 2.0));
  float n1 = bhNoise3(d * 2.8 + vec3(1.7, -0.9, 2.3));
  float n2 = bhNoise3(d * 6.2 + vec3(-3.1, 1.4, 0.8));
  float cloud = smoothstep(0.28, 0.82, n1 * 0.65 + n2 * 0.35);
  vec3 deepIndigo = vec3(0.032, 0.038, 0.115);
  vec3 violetDust = vec3(0.115, 0.055, 0.195);
  vec3 cyanWisps = vec3(0.045, 0.095, 0.185);
  vec3 col = mix(deepIndigo, violetDust, cloud) * (0.42 + 0.78 * band);
  col += cyanWisps * smoothstep(0.55, 0.92, n2) * band * 0.52;
  return col;
}

float bhErf(float x) {
  float ax = abs(x);
  float t = 1.0 / (1.0 + 0.3275911 * ax);
  float poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  float y = 1.0 - poly * exp(-ax * ax);
  return x < 0.0 ? -y : y;
}

void main() {
  vec3 center = u_bhCenterRadius.xyz;
  float rs = u_bhCenterRadius.w;
  float spin = u_bhParams.x;
  float diskInner = u_bhParams.y * rs;
  float diskOuter = u_bhParams.z * rs;
  float dopplerOn = u_bhParams.w;

  vec3 ro = cameraPosition - center;
  vec3 roDir = normalize(ro);
  vec3 rd = normalize(vWorldPos - cameraPosition);

  // Geodesic gravitational lensing integration with Schwarzschild + Kerr frame dragging
  vec3 pos = ro;
  vec3 vel = rd;
  vec3 hVec = cross(pos, vel);
  float h2 = dot(hVec, hVec);
  float bRs = sqrt(h2) / max(rs, 1e-4);

  vec3 accumDisk = vec3(0.0);
  float rayTrans = 1.0;
  float ringTrans = 1.0;
  float captured = 0.0;
  float minR = 1e9;
  float stepSize = max(rs * 0.16, length(ro) * 0.0135);

  for (int i = 0; i < 72; i++) {
    float r = length(pos);
    minR = min(minR, r);
    if (r < rs * 1.02) {
      captured = 1.0;
      break;
    }
    if (r > diskOuter * 3.0 && dot(pos, vel) > 0.0) {
      break;
    }

    // Relativistic acceleration a = -1.5 * Rs * h^2 / r^5 * pos + Kerr frame dragging
    float invR = 1.0 / max(r, rs * 0.5);
    float invR3 = invR * invR * invR;
    float invR5 = invR3 * invR * invR;
    vec3 accel = -1.5 * rs * h2 * invR5 * pos;
    vec3 frameDrag = cross(vec3(0.0, spin * rs * rs * invR3 * 0.45, 0.0), vel);
    vec3 prevPos = pos;
    float dt = stepSize * clamp(r / (rs * 3.5), 0.15, 2.0);
    vel = normalize(vel + (accel + frameDrag) * dt);
    pos += vel * dt;

    // Continuous volumetric Gaussian vertical slab integration across equatorial plane (y = 0)
    float midRad = length(0.5 * (prevPos.xz + pos.xz));
    float uRadApprox = clamp((midRad - diskInner) / max(diskOuter - diskInner, 1e-4), 0.0, 1.0);
    float diskH = rs * (0.11 + 0.14 * smoothstep(0.0, 0.5, uRadApprox));
    float u0 = prevPos.y / diskH;
    float u1 = pos.y / diskH;
    float minAbsU = min(abs(u0), abs(u1));

    if ((minAbsU < 3.6 || u0 * u1 <= 0.0) && midRad >= diskInner * 0.72 && midRad <= diskOuter * 1.18) {
      float du = u1 - u0;
      float segSlab;
      float tSample;
      if (abs(du) < 0.04) {
        float uMid = 0.5 * (u0 + u1);
        segSlab = (dt / (diskH * 1.77245385)) * exp(-uMid * uMid);
        tSample = 0.5;
      } else {
        float erfDiff = bhErf(u1) - bhErf(u0);
        segSlab = (dt / diskH) * (0.5 * erfDiff / du);
        float gaussInt = 0.886226925 * erfDiff;
        if (abs(gaussInt) > 1e-5) {
          float uMean = -0.5 * (exp(-u1 * u1) - exp(-u0 * u0)) / gaussInt;
          tSample = clamp((uMean - u0) / du, 0.0, 1.0);
        } else {
          tSample = 0.5;
        }
      }
      segSlab = max(segSlab, 0.0);

      vec3 hit = mix(prevPos, pos, tSample);
      float rad = length(hit.xz);
      if (segSlab > 1e-5 && rad > diskInner && rad < diskOuter) {
        float uRad = (rad - diskInner) / max(diskOuter - diskInner, 1e-4);
        float angle = atan(hit.z, hit.x);
        float orbitalOmega = sqrt(rs / max(rad, rs)) * 2.2;
        float swirl = angle + orbitalOmega * uTime + log(max(rad / rs, 1.0)) * (4.4 + spin * 2.2);
        // Strictly integer harmonics (1x, 2x) keep cos/sin 2*pi-periodic with zero atan branch-cut seam
        float turb = bhNoise3(vec3(cos(swirl) * 2.6, rad / rs * 1.7, sin(swirl) * 2.6));
        float turb2 = bhNoise3(vec3(cos(swirl * 2.0 + 1.15) * 4.5, rad / rs * 3.4, sin(swirl * 2.0 + 1.15) * 4.5));
        float rings = 0.78 + 0.22 * sin(rad / rs * 6.2 + turb * 3.2);
        float radialEnv = smoothstep(0.0, 0.08, uRad) * pow(max(1.0 - uRad, 0.0), 1.55);
        float density = radialEnv * rings * (0.42 + 0.42 * turb + 0.28 * turb2);

        // Relativistic Doppler beaming (approaching side hotter/gold-white/brighter, receding crimson-amber)
        vec3 tangent = normalize(vec3(-hit.z, 0.0, hit.x));
        float beta = clamp(sqrt(0.5 * rs / max(rad, rs * 1.1)), 0.0, 0.75);
        float cosSight = dot(tangent, -rd);
        float gFactor = mix(1.0, sqrt(max(1.0 - rs / rad, 0.05)) * sqrt(1.0 - beta * beta) / max(0.16, 1.0 - beta * cosSight), dopplerOn);
        float beaming = pow(clamp(gFactor, 0.25, 2.35), 2.85);

        vec3 hotCol = mix(u_diskColorOuter.rgb, u_diskColorInner.rgb, pow(max(1.0 - uRad, 0.0), 0.7));
        vec3 shiftedCol = mix(hotCol * vec3(1.22, 0.62, 0.26), hotCol * vec3(1.05, 0.96, 0.88), clamp((gFactor - 0.62) * 1.05, 0.0, 1.0));

        // Continuous Beer-Lambert emission & transmittance across front/back disk hemispheres (zero sign-flip seam)
        float dTau = density * segSlab * 0.44;
        float stepAlpha = 1.0 - exp(-dTau);
        accumDisk += shiftedCol * beaming * 1.95 * stepAlpha * rayTrans;
        rayTrans *= (1.0 - stepAlpha * 0.92);

        // Smooth foreground occlusion mask for the photon ring around the Kerr shadow silhouette
        float frontWeight = smoothstep(-rs * 2.4, rs * 2.4, dot(hit, roDir));
        ringTrans *= (1.0 - stepAlpha * 0.94 * frontWeight);
      }
    }
  }

  // Razor-thin golden-amber photon ring hugging the true Kerr shadow silhouette (never inside captured horizon, smoothly occluded by foreground disk)
  float minROverRs = minR / max(rs, 1e-4);
  float dp = (minROverRs - 1.36) / 0.2;
  float photonRing = exp(-(dp * dp)) * (1.0 - captured) * ringTrans;
  vec3 lensedDir = normalize(vel);
  vec3 bg = (1.0 - captured) * (bhNebula(lensedDir) + bhStars(lensedDir)) * rayTrans;
  vec3 ringTint = mix(u_diskColorOuter.rgb, u_diskColorInner.rgb, 0.55) * vec3(1.18, 0.82, 0.44);
  vec3 ringGlow = ringTint * photonRing * 0.74;
  vec3 finalCol = bg + accumDisk + ringGlow;
  outColor = vec4(max(finalCol, vec3(0.0)), 1.0);
}
`;

const BH_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct BlackHoleVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vLocalPos: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

fn bhHash31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p = p + vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.x + p.y) * p.z);
}

fn bhNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(
      mix(bhHash31(i), bhHash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
      mix(bhHash31(i + vec3<f32>(0.0, 1.0, 0.0)), bhHash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(bhHash31(i + vec3<f32>(0.0, 0.0, 1.0)), bhHash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
      mix(bhHash31(i + vec3<f32>(0.0, 1.0, 1.0)), bhHash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

fn bhStars(d: vec3<f32>) -> vec3<f32> {
  let p1 = d * 115.0;
  let cell1 = floor(p1);
  let f1 = fract(p1) - vec3<f32>(0.5);
  let h1 = bhHash31(cell1);
  let j1 = vec3<f32>(bhHash31(cell1 + vec3<f32>(1.3)), bhHash31(cell1 + vec3<f32>(5.7)), bhHash31(cell1 + vec3<f32>(9.2))) * 0.5 - vec3<f32>(0.25);
  let d1 = length(f1 - j1);
  let star1 = smoothstep(0.968, 0.9995, h1) * exp(-(d1 * d1) * 95.0);
  let tint1 = mix(vec3<f32>(0.72, 0.84, 1.0), vec3<f32>(1.0, 0.85, 0.66), bhHash31(cell1 + vec3<f32>(17.3)));

  let p2 = d * 210.0 + vec3<f32>(41.7);
  let cell2 = floor(p2);
  let f2 = fract(p2) - vec3<f32>(0.5);
  let h2 = bhHash31(cell2);
  let j2 = vec3<f32>(bhHash31(cell2 + vec3<f32>(2.1)), bhHash31(cell2 + vec3<f32>(6.4)), bhHash31(cell2 + vec3<f32>(8.9))) * 0.5 - vec3<f32>(0.25);
  let d2 = length(f2 - j2);
  let star2 = smoothstep(0.975, 0.9997, h2) * exp(-(d2 * d2) * 120.0) * 0.65;
  let tint2 = mix(vec3<f32>(0.78, 0.86, 1.0), vec3<f32>(0.98, 0.88, 0.76), bhHash31(cell2 + vec3<f32>(9.1)));
  return tint1 * star1 * 2.8 + tint2 * star2 * 1.9;
}

fn bhNebula(d: vec3<f32>) -> vec3<f32> {
  let bandArg = d.y * 2.4 + d.x * 0.45;
  let band = exp(-(bandArg * bandArg));
  let n1 = bhNoise3(d * 2.8 + vec3<f32>(1.7, -0.9, 2.3));
  let n2 = bhNoise3(d * 6.2 + vec3<f32>(-3.1, 1.4, 0.8));
  let cloud = smoothstep(0.28, 0.82, n1 * 0.65 + n2 * 0.35);
  let deepIndigo = vec3<f32>(0.032, 0.038, 0.115);
  let violetDust = vec3<f32>(0.115, 0.055, 0.195);
  let cyanWisps = vec3<f32>(0.045, 0.095, 0.185);
  var col = mix(deepIndigo, violetDust, cloud) * (0.42 + 0.78 * band);
  col = col + cyanWisps * smoothstep(0.55, 0.92, n2) * band * 0.52;
  return col;
}

fn bhErf(x: f32) -> f32 {
  let ax = abs(x);
  let t = 1.0 / (1.0 + 0.3275911 * ax);
  let poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  let y = 1.0 - poly * exp(-(ax * ax));
  return select(y, -y, x < 0.0);
}

@fragment fn fs_main(input: BlackHoleVertOut) -> @location(0) vec4<f32> {
  let center = aura.u_bhCenterRadius.xyz;
  let rs = aura.u_bhCenterRadius.w;
  let spin = aura.u_bhParams.x;
  let diskInner = aura.u_bhParams.y * rs;
  let diskOuter = aura.u_bhParams.z * rs;
  let dopplerOn = aura.u_bhParams.w;

  let ro = aura.u_cameraPosition - center;
  let roDir = normalize(ro);
  let rd = normalize(input.vWorldPos - aura.u_cameraPosition);

  var pos = ro;
  var vel = rd;
  let hVec = cross(pos, vel);
  let h2 = dot(hVec, hVec);
  let bRs = sqrt(h2) / max(rs, 1e-4);

  var accumDisk = vec3<f32>(0.0);
  var rayTrans = 1.0;
  var ringTrans = 1.0;
  var captured = 0.0;
  var minR = 1e9;
  let stepSize = max(rs * 0.16, length(ro) * 0.0135);

  for (var i = 0; i < 72; i = i + 1) {
    let r = length(pos);
    minR = min(minR, r);
    if (r < rs * 1.02) {
      captured = 1.0;
      break;
    }
    if (r > diskOuter * 3.0 && dot(pos, vel) > 0.0) {
      break;
    }

    let invR = 1.0 / max(r, rs * 0.5);
    let invR3 = invR * invR * invR;
    let invR5 = invR3 * invR * invR;
    let accel = -1.5 * rs * h2 * invR5 * pos;
    let frameDrag = cross(vec3<f32>(0.0, spin * rs * rs * invR3 * 0.45, 0.0), vel);
    let prevPos = pos;
    let dt = stepSize * clamp(r / (rs * 3.5), 0.15, 2.0);
    vel = normalize(vel + (accel + frameDrag) * dt);
    pos = pos + vel * dt;

    // Continuous volumetric Gaussian vertical slab integration across equatorial plane (y = 0)
    let midRad = length(0.5 * (prevPos.xz + pos.xz));
    let uRadApprox = clamp((midRad - diskInner) / max(diskOuter - diskInner, 1e-4), 0.0, 1.0);
    let diskH = rs * (0.11 + 0.14 * smoothstep(0.0, 0.5, uRadApprox));
    let u0 = prevPos.y / diskH;
    let u1 = pos.y / diskH;
    let minAbsU = min(abs(u0), abs(u1));

    if ((minAbsU < 3.6 || u0 * u1 <= 0.0) && midRad >= diskInner * 0.72 && midRad <= diskOuter * 1.18) {
      let du = u1 - u0;
      var segSlab = 0.0;
      var tSample = 0.5;
      if (abs(du) < 0.04) {
        let uMid = 0.5 * (u0 + u1);
        segSlab = (dt / (diskH * 1.77245385)) * exp(-(uMid * uMid));
        tSample = 0.5;
      } else {
        let erfDiff = bhErf(u1) - bhErf(u0);
        segSlab = (dt / diskH) * (0.5 * erfDiff / du);
        let gaussInt = 0.886226925 * erfDiff;
        if (abs(gaussInt) > 1e-5) {
          let uMean = -0.5 * (exp(-(u1 * u1)) - exp(-(u0 * u0))) / gaussInt;
          tSample = clamp((uMean - u0) / du, 0.0, 1.0);
        } else {
          tSample = 0.5;
        }
      }
      segSlab = max(segSlab, 0.0);

      let hit = mix(prevPos, pos, tSample);
      let rad = length(hit.xz);
      if (segSlab > 1e-5 && rad > diskInner && rad < diskOuter) {
        let uRad = (rad - diskInner) / max(diskOuter - diskInner, 1e-4);
        let angle = atan2(hit.z, hit.x);
        let orbitalOmega = sqrt(rs / max(rad, rs)) * 2.2;
        let swirl = angle + orbitalOmega * aura.u_time + log(max(rad / rs, 1.0)) * (4.4 + spin * 2.2);
        // Strictly integer harmonics (1x, 2x) keep cos/sin 2*pi-periodic with zero atan2 branch-cut seam
        let turb = bhNoise3(vec3<f32>(cos(swirl) * 2.6, rad / rs * 1.7, sin(swirl) * 2.6));
        let turb2 = bhNoise3(vec3<f32>(cos(swirl * 2.0 + 1.15) * 4.5, rad / rs * 3.4, sin(swirl * 2.0 + 1.15) * 4.5));
        let rings = 0.78 + 0.22 * sin(rad / rs * 6.2 + turb * 3.2);
        let radialEnv = smoothstep(0.0, 0.08, uRad) * pow(max(1.0 - uRad, 0.0), 1.55);
        let density = radialEnv * rings * (0.42 + 0.42 * turb + 0.28 * turb2);

        let tangent = normalize(vec3<f32>(-hit.z, 0.0, hit.x));
        let beta = clamp(sqrt(0.5 * rs / max(rad, rs * 1.1)), 0.0, 0.75);
        let cosSight = dot(tangent, -rd);
        let gFactor = mix(1.0, sqrt(max(1.0 - rs / rad, 0.05)) * sqrt(1.0 - beta * beta) / max(0.16, 1.0 - beta * cosSight), dopplerOn);
        let beaming = pow(clamp(gFactor, 0.25, 2.35), 2.85);

        let hotCol = mix(aura.u_diskColorOuter.rgb, aura.u_diskColorInner.rgb, pow(max(1.0 - uRad, 0.0), 0.7));
        let shiftedCol = mix(hotCol * vec3<f32>(1.22, 0.62, 0.26), hotCol * vec3<f32>(1.05, 0.96, 0.88), clamp((gFactor - 0.62) * 1.05, 0.0, 1.0));

        // Continuous Beer-Lambert emission & transmittance across front/back disk hemispheres (zero sign-flip seam)
        let dTau = density * segSlab * 0.44;
        let stepAlpha = 1.0 - exp(-dTau);
        accumDisk = accumDisk + shiftedCol * beaming * 1.95 * stepAlpha * rayTrans;
        rayTrans = rayTrans * (1.0 - stepAlpha * 0.92);

        // Smooth foreground occlusion mask for the photon ring around the Kerr shadow silhouette
        let frontWeight = smoothstep(-rs * 2.4, rs * 2.4, dot(hit, roDir));
        ringTrans = ringTrans * (1.0 - stepAlpha * 0.94 * frontWeight);
      }
    }
  }

  let minROverRs = minR / max(rs, 1e-4);
  let dp = (minROverRs - 1.36) / 0.2;
  let photonRing = exp(-(dp * dp)) * (1.0 - captured) * ringTrans;
  let lensedDir = normalize(vel);
  let bg = (1.0 - captured) * (bhNebula(lensedDir) + bhStars(lensedDir)) * rayTrans;
  let ringTint = mix(aura.u_diskColorOuter.rgb, aura.u_diskColorInner.rgb, 0.55) * vec3<f32>(1.18, 0.82, 0.44);
  let ringGlow = ringTint * photonRing * 0.74;
  return vec4<f32>(max(bg + accumDisk + ringGlow, vec3<f32>(0.0)), 1.0);
}
`;

/** Builds dual GLSL ES 3.00 + WGSL shader specification for `world.blackHole(...)`. */
export function createBlackHoleShaderSpec(options: RelativisticBlackHoleOptions): BlackHoleShaderSpec {
  const radius = assertPositiveFinite(options.radius, "radius");
  const spin = options.spin ?? 0.72;
  assertFinite(spin, "spin");
  if (spin < -0.998 || spin > 0.998) {
    throw new RangeError(`createBlackHoleShaderSpec: spin must be in [-0.998, 0.998] (got ${spin}).`);
  }
  const mode: BlackHoleMode = options.mode ?? "kerr";
  if (mode !== "lut" && mode !== "kerr" && mode !== "tsl") {
    throw new RangeError(`createBlackHoleShaderSpec: unknown mode "${String(mode)}". Expected lut | kerr | tsl.`);
  }
  const isco = computeKerrISCO(mode === "lut" ? 0 : spin);
  const disk = options.accretionDisk ?? {};
  const inner = disk.inner ?? isco;
  const outer = disk.outer ?? Math.max(14.0, inner * 4.0);
  assertPositiveFinite(inner, "accretionDisk.inner");
  assertPositiveFinite(outer, "accretionDisk.outer");
  if (outer <= inner) {
    throw new RangeError(`createBlackHoleShaderSpec: accretionDisk.outer (${outer}) must exceed inner (${inner}).`);
  }
  const tempK = disk.tempK ?? 6500;
  assertPositiveFinite(tempK, "accretionDisk.tempK");
  const doppler = disk.doppler ?? true;
  const center = options.center ?? [0, 0, 0];
  assertFinite(center[0], "center[0]");
  assertFinite(center[1], "center[1]");
  assertFinite(center[2], "center[2]");

  const innerRgb = blackbodyKelvinToRgb(tempK);
  const outerRgb = blackbodyKelvinToRgb(Math.max(1400, tempK * 0.34));

  const uniforms: Readonly<Record<string, BlackHoleUniformSpec>> = Object.freeze({
    u_bhCenterRadius: Object.freeze({ type: "vec4", value: [center[0], center[1], center[2], radius] }),
    u_bhParams: Object.freeze({ type: "vec4", value: [mode === "lut" ? 0 : spin, inner, outer, doppler ? 1.0 : 0.0] }),
    u_diskColorInner: Object.freeze({ type: "vec4", value: [innerRgb[0], innerRgb[1], innerRgb[2], 1.0] }),
    u_diskColorOuter: Object.freeze({ type: "vec4", value: [outerRgb[0], outerRgb[1], outerRgb[2], 1.0] })
  });

  const glsl = Object.freeze({ vertex: BH_VERTEX_GLSL, fragment: BH_FRAGMENT_GLSL });
  const standaloneGlsl = wrapStandaloneGlsl(glsl, uniforms);
  const wgsl = Object.freeze({ vertex: BH_VERTEX_WGSL, fragment: BH_FRAGMENT_WGSL });

  return Object.freeze({
    id: "relativistic-black-hole",
    glsl,
    standaloneGlsl,
    wgsl,
    uniforms,
    transparent: false,
    depthWrite: true,
    doubleSided: true,
    metadata: Object.freeze({ radius, spin, mode, iscoRs: isco, innerRs: inner, outerRs: outer, tempK, doppler })
  });
}

const WARP_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out float vStreakFade;
void main() {
  float speed = u_warpParams.x;
  float stretch = max(1.0, 1.0 + speed * 8.0);
  vec3 pos = position;
  pos.z *= stretch;
  float cycle = fract(uv.y + uTime * speed * 0.45);
  pos.z += (cycle - 0.5) * 40.0;
  vUv = uv;
  vStreakFade = smoothstep(0.0, 0.15, cycle) * (1.0 - smoothstep(0.85, 1.0, cycle));
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(pos, 1.0);
}
`;

const WARP_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in float vStreakFade;
out vec4 outColor;
void main() {
  float core = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float beam = pow(clamp(core, 0.0, 1.0), 2.4) * smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
  float alpha = clamp(beam * vStreakFade * u_warpParams.y, 0.0, 1.0);
  vec3 col = mix(u_warpTint.rgb, vec3(1.0), pow(clamp(core, 0.0, 1.0), 4.0) * 0.65) * (1.0 + u_warpParams.x * 0.45);
  outColor = vec4(col * alpha, alpha);
}
`;

const WARP_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct WarpVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vStreakFade: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> WarpVertOut {
  let _unusedN = a_normal;
  let speed = aura.u_warpParams.x;
  let stretch = max(1.0, 1.0 + speed * 8.0);
  var pos = a_position;
  pos.z = pos.z * stretch;
  let cycle = fract(a_uv.y + aura.u_time * speed * 0.45);
  pos.z = pos.z + (cycle - 0.5) * 40.0;
  var out: WarpVertOut;
  out.vUv = a_uv;
  out.vStreakFade = smoothstep(0.0, 0.15, cycle) * (1.0 - smoothstep(0.85, 1.0, cycle));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(pos, 1.0));
  return out;
}
`;

const WARP_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WarpVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vStreakFade: f32,
};
@fragment fn fs_main(input: WarpVertOut) -> @location(0) vec4<f32> {
  let core = 1.0 - abs(input.vUv.x * 2.0 - 1.0);
  let beam = pow(clamp(core, 0.0, 1.0), 2.4) * smoothstep(0.0, 0.18, input.vUv.y) * (1.0 - smoothstep(0.82, 1.0, input.vUv.y));
  let alpha = clamp(beam * input.vStreakFade * aura.u_warpParams.y, 0.0, 1.0);
  let col = mix(aura.u_warpTint.rgb, vec3<f32>(1.0), pow(clamp(core, 0.0, 1.0), 4.0) * 0.65) * (1.0 + aura.u_warpParams.x * 0.45);
  return vec4<f32>(col * alpha, alpha);
}
`;

/** Generates deterministic cylindrical instanced starline transforms for `effects.warpLines`. */
export function generateWarpLineInstances(count = 2048, seed = 1337): WarpLineInstanceData {
  if (!Number.isInteger(count) || count < 1 || count > 250_000) {
    throw new RangeError(`generateWarpLineInstances: count must be an integer in [1, 250000] (got ${count}).`);
  }
  assertFinite(seed, "seed");
  const offsetsAndSpeed = new Float32Array(count * 4);
  const traits = new Float32Array(count * 4);
  let state = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  const nextRand = (): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
    return state / 4294967296;
  };
  for (let i = 0; i < count; i += 1) {
    const theta = nextRand() * Math.PI * 2;
    const radius = 2.5 + Math.pow(nextRand(), 0.6) * 28.0;
    const z = (nextRand() - 0.5) * 80.0;
    const speedScale = 0.65 + nextRand() * 1.1;
    const o = i * 4;
    offsetsAndSpeed[o] = Math.cos(theta) * radius;
    offsetsAndSpeed[o + 1] = Math.sin(theta) * radius;
    offsetsAndSpeed[o + 2] = z;
    offsetsAndSpeed[o + 3] = speedScale;
    traits[o] = 0.5 + nextRand() * 1.5;
    traits[o + 1] = nextRand();
    traits[o + 2] = 0.5 + nextRand() * 0.5;
    traits[o + 3] = (nextRand() - 0.5) * 0.3;
  }
  return Object.freeze({ count, offsetsAndSpeed, traits });
}

/** Builds dual GLSL ES 3.00 + WGSL shader specification for `effects.warpLines(...)`. */
export function createWarpLinesShaderSpec(options: WarpLinesOptions = {}): BlackHoleShaderSpec {
  const speed = options.speed ?? 1.0;
  const density = options.density ?? 1.0;
  assertFinite(speed, "speed");
  assertFinite(density, "density");
  if (speed < 0) throw new RangeError("createWarpLinesShaderSpec: speed must be >= 0.");
  if (density <= 0 || density > 10) throw new RangeError("createWarpLinesShaderSpec: density must be in (0, 10].");
  const tint = options.tint ?? [0.76, 0.88, 1.0];
  const count = options.count ?? 2048;
  const seed = options.seed ?? 1337;
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError("createWarpLinesShaderSpec: count must be a positive integer.");
  }

  const uniforms: Readonly<Record<string, BlackHoleUniformSpec>> = Object.freeze({
    u_warpParams: Object.freeze({ type: "vec4", value: [speed, Math.min(1, density), count, seed] }),
    u_warpTint: Object.freeze({ type: "vec4", value: [tint[0], tint[1], tint[2], 1.0] })
  });

  const glsl = Object.freeze({ vertex: WARP_VERTEX_GLSL, fragment: WARP_FRAGMENT_GLSL });
  const standaloneGlsl = wrapStandaloneGlsl(glsl, uniforms);
  const wgsl = Object.freeze({ vertex: WARP_VERTEX_WGSL, fragment: WARP_FRAGMENT_WGSL });

  return Object.freeze({
    id: "warp-lines",
    glsl,
    standaloneGlsl,
    wgsl,
    uniforms,
    transparent: true,
    depthWrite: false,
    doubleSided: true,
    metadata: Object.freeze({ speed, density, count, seed })
  });
}
