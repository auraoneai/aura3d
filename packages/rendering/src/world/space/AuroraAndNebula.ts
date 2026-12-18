/**
 * Aura3D 6.4.0 — Raymarched + Ribbon Aurora Borealis Curtains (with Ground-
 * Reflection Ambient Tint) & Baked / Raymarched Milky Way Nebulae
 * (Dual GLSL ES 3.00 + WebGPU WGSL).
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

export type AuroraMode = "raymarched" | "ribbon";
export type NebulaPalette = "carina" | "orion" | "crab" | "deep-violet";
export type NebulaMode = "baked" | "raymarched";
export type SpaceSkyUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface SpaceSkyUniformSpec {
  readonly type: SpaceSkyUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface AuroraOptions {
  /** Curtain brightness multiplier in [0, 8] (default 1.35). */
  readonly intensity?: number;
  /** Curtain base altitude in km (default 110 km, must be > 0). */
  readonly altitude?: number;
  /** Up to 3 linear RGB emission colors `[lowerFringe, greenCore, upperCrown]`. */
  readonly colors?: readonly (readonly [number, number, number])[];
  /** Animation speed multiplier (default 1.0, >= 0). */
  readonly speed?: number;
  /** Ground-reflection tint contribution in [0, 2] (default 0.45). */
  readonly groundTint?: number;
  /** `"raymarched"` volumetric sky curtains (default) or lightweight `"ribbon"` curtain strip. */
  readonly mode?: AuroraMode;
}

export interface NebulaPaletteDescriptor {
  readonly palette: NebulaPalette;
  readonly primaryEmission: readonly [number, number, number];
  readonly secondaryEmission: readonly [number, number, number];
  readonly dustAbsorption: readonly [number, number, number];
  readonly coreGlow: readonly [number, number, number];
}

export interface NebulaOptions {
  /** Deterministic procedural seed (default 42). */
  readonly seed?: number;
  /** Spectral palette preset (default `"carina"`). */
  readonly palette?: NebulaPalette;
  /** Galactic-plane Milky Way band intensity in [0, 4] (default 1.0). */
  readonly milkyWay?: number;
  /** Background starfield density multiplier in [0, 4] (default 1.0). */
  readonly starDensity?: number;
  /** `"raymarched"` volumetric nebula or `"baked"` equirectangular environment (default `"raymarched"`). */
  readonly mode?: NebulaMode;
}

export interface SpaceSkyShaderSpec {
  readonly id: "sky-aurora-raymarched" | "sky-aurora-ribbon" | "sky-nebula";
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
  readonly uniforms: Readonly<Record<string, SpaceSkyUniformSpec>>;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly doubleSided: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface BakedNebulaEquirectangular {
  readonly width: number;
  readonly height: number;
  readonly palette: NebulaPalette;
  readonly seed: number;
  /** Linear HDR RGBA Float32Array of length `width * height * 4`. */
  readonly data: Float32Array;
}

export const NEBULA_PALETTES: Readonly<Record<NebulaPalette, NebulaPaletteDescriptor>> = Object.freeze({
  carina: Object.freeze({
    palette: "carina",
    primaryEmission: Object.freeze([0.96, 0.38, 0.16] as const),
    secondaryEmission: Object.freeze([0.14, 0.56, 0.88] as const),
    dustAbsorption: Object.freeze([0.08, 0.04, 0.03] as const),
    coreGlow: Object.freeze([1.0, 0.78, 0.52] as const)
  }),
  orion: Object.freeze({
    palette: "orion",
    primaryEmission: Object.freeze([0.88, 0.24, 0.46] as const),
    secondaryEmission: Object.freeze([0.24, 0.48, 0.96] as const),
    dustAbsorption: Object.freeze([0.06, 0.04, 0.09] as const),
    coreGlow: Object.freeze([0.92, 0.88, 1.0] as const)
  }),
  crab: Object.freeze({
    palette: "crab",
    primaryEmission: Object.freeze([0.22, 0.84, 0.78] as const),
    secondaryEmission: Object.freeze([0.95, 0.42, 0.20] as const),
    dustAbsorption: Object.freeze([0.04, 0.06, 0.08] as const),
    coreGlow: Object.freeze([0.66, 0.92, 1.0] as const)
  }),
  "deep-violet": Object.freeze({
    palette: "deep-violet",
    primaryEmission: Object.freeze([0.48, 0.18, 0.88] as const),
    secondaryEmission: Object.freeze([0.16, 0.34, 0.78] as const),
    dustAbsorption: Object.freeze([0.03, 0.02, 0.06] as const),
    coreGlow: Object.freeze([0.82, 0.62, 1.0] as const)
  })
});

const VALID_NEBULA_PALETTES = new Set<string>(Object.keys(NEBULA_PALETTES));

const DEFAULT_AURORA_COLORS: readonly (readonly [number, number, number])[] = Object.freeze([
  Object.freeze([0.12, 0.96, 0.48] as const), // 557.7 nm oxygen emerald green
  Object.freeze([0.18, 0.52, 0.95] as const), // 427.8 nm nitrogen blue-violet
  Object.freeze([0.78, 0.16, 0.56] as const)  // 630.0 nm upper oxygen crimson-violet
]);

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

function uniformTypeToGlsl(type: SpaceSkyUniformType): string {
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
  uniforms: Readonly<Record<string, SpaceSkyUniformSpec>>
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

const SKY_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vDir;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vDir = normalize(position);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SKY_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct SpaceSkyVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vDir: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SpaceSkyVertOut {
  let _unusedN = a_normal;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: SpaceSkyVertOut;
  out.vWorldPos = world.xyz;
  out.vDir = normalize(a_position);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const AURORA_RAYMARCH_FRAG_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vDir;
in vec2 vUv;
out vec4 outColor;

float auHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float auNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(auHash21(i), auHash21(i + vec2(1.0, 0.0)), u.x),
    mix(auHash21(i + vec2(0.0, 1.0)), auHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float auCurtain(vec2 p, float t) {
  float wave = sin(p.x * 1.45 + t * 0.42 + sin(p.y * 0.85 - t * 0.28) * 1.35);
  float ridge = abs(p.y - wave * 0.72);
  float fold = exp(-ridge * 2.8);
  float striations = 0.5 + 0.5 * auNoise2(vec2(p.x * 5.2 + t * 0.35, p.y * 2.1));
  return fold * striations;
}

void main() {
  vec3 rd = normalize(vDir);
  float intensity = u_auroraParams.x;
  float altitude = u_auroraParams.y;
  float speed = u_auroraParams.z;
  float groundTint = u_auroraParams.w;

  if (rd.y <= 0.01) {
    // Below horizon: soft emerald ground-reflection bounce tint
    vec3 bounce = mix(u_auroraColorA.rgb, u_auroraColorB.rgb, 0.25) * groundTint * intensity * 0.14 * smoothstep(-0.35, 0.01, rd.y);
    outColor = vec4(bounce, clamp(groundTint * 0.35, 0.0, 1.0));
    return;
  }

  float t = uTime * speed;
  vec3 accum = vec3(0.0);
  float totalAlpha = 0.0;

  for (int i = 0; i < 16; i++) {
    float fi = (float(i) + 0.5) / 16.0;
    float layerAlt = (altitude + fi * 95.0) / 110.0;
    vec2 p = rd.xz / max(rd.y, 0.06) * layerAlt * 1.25;
    float c1 = auCurtain(p + vec2(fi * 0.35, -t * 0.08), t);
    float c2 = auCurtain(p * 1.65 - vec2(t * 0.12, fi * 0.5), t * 1.2) * 0.6;
    float d = (c1 + c2) * smoothstep(0.0, 0.18, fi) * pow(max(1.0 - fi, 0.0), 1.35);

    vec3 bandCol = mix(u_auroraColorA.rgb, u_auroraColorB.rgb, smoothstep(0.1, 0.55, fi));
    bandCol = mix(bandCol, u_auroraColorC.rgb, smoothstep(0.55, 0.95, fi));
    accum += bandCol * d * 0.24;
    totalAlpha += d * 0.18;
  }

  float horizonFade = smoothstep(0.01, 0.22, rd.y);
  vec3 color = accum * intensity * horizonFade;
  outColor = vec4(max(color, vec3(0.0)), clamp(totalAlpha * horizonFade, 0.0, 1.0));
}
`;

const AURORA_RAYMARCH_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct SpaceSkyVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vDir: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

fn auHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(123.34, 456.21));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32)));
  return fract(p.x * p.y);
}

fn auNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(auHash21(i), auHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(auHash21(i + vec2<f32>(0.0, 1.0)), auHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn auCurtain(p: vec2<f32>, t: f32) -> f32 {
  let wave = sin(p.x * 1.45 + t * 0.42 + sin(p.y * 0.85 - t * 0.28) * 1.35);
  let ridge = abs(p.y - wave * 0.72);
  let fold = exp(-ridge * 2.8);
  let striations = 0.5 + 0.5 * auNoise2(vec2<f32>(p.x * 5.2 + t * 0.35, p.y * 2.1));
  return fold * striations;
}

@fragment fn fs_main(input: SpaceSkyVertOut) -> @location(0) vec4<f32> {
  let rd = normalize(input.vDir);
  let intensity = aura.u_auroraParams.x;
  let altitude = aura.u_auroraParams.y;
  let speed = aura.u_auroraParams.z;
  let groundTint = aura.u_auroraParams.w;

  if (rd.y <= 0.01) {
    let bounce = mix(aura.u_auroraColorA.rgb, aura.u_auroraColorB.rgb, 0.25) * groundTint * intensity * 0.14 * smoothstep(-0.35, 0.01, rd.y);
    return vec4<f32>(bounce, clamp(groundTint * 0.35, 0.0, 1.0));
  }

  let t = aura.u_time * speed;
  var accum = vec3<f32>(0.0);
  var totalAlpha = 0.0;

  for (var i = 0; i < 16; i = i + 1) {
    let fi = (f32(i) + 0.5) / 16.0;
    let layerAlt = (altitude + fi * 95.0) / 110.0;
    let p = rd.xz / max(rd.y, 0.06) * layerAlt * 1.25;
    let c1 = auCurtain(p + vec2<f32>(fi * 0.35, -t * 0.08), t);
    let c2 = auCurtain(p * 1.65 - vec2<f32>(t * 0.12, fi * 0.5), t * 1.2) * 0.6;
    let d = (c1 + c2) * smoothstep(0.0, 0.18, fi) * pow(max(1.0 - fi, 0.0), 1.35);

    var bandCol = mix(aura.u_auroraColorA.rgb, aura.u_auroraColorB.rgb, smoothstep(0.1, 0.55, fi));
    bandCol = mix(bandCol, aura.u_auroraColorC.rgb, smoothstep(0.55, 0.95, fi));
    accum = accum + bandCol * d * 0.24;
    totalAlpha = totalAlpha + d * 0.18;
  }

  let horizonFade = smoothstep(0.01, 0.22, rd.y);
  let color = accum * intensity * horizonFade;
  return vec4<f32>(max(color, vec3<f32>(0.0)), clamp(totalAlpha * horizonFade, 0.0, 1.0));
}
`;

const AURORA_RIBBON_FRAG_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vDir;
in vec2 vUv;
out vec4 outColor;

void main() {
  float t = uTime * u_auroraParams.z;
  float h = clamp(vUv.y, 0.0, 1.0);
  float ray1 = 0.5 + 0.5 * sin(vUv.x * 28.0 + t * 1.3 + sin(vUv.x * 7.0 - t * 0.5) * 2.0);
  float ray2 = 0.5 + 0.5 * sin(vUv.x * 64.0 - t * 0.85);
  float vertical = smoothstep(0.0, 0.16, h) * pow(max(1.0 - h, 0.0), 1.75);
  float edgeMask = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
  float energy = (0.45 + 0.35 * ray1 + 0.20 * ray2) * vertical * edgeMask;

  vec3 col = mix(u_auroraColorA.rgb, u_auroraColorB.rgb, smoothstep(0.15, 0.55, h));
  col = mix(col, u_auroraColorC.rgb, smoothstep(0.58, 0.96, h));
  outColor = vec4(col * energy * u_auroraParams.x, clamp(energy, 0.0, 1.0));
}
`;

const AURORA_RIBBON_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct SpaceSkyVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vDir: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@fragment fn fs_main(input: SpaceSkyVertOut) -> @location(0) vec4<f32> {
  let t = aura.u_time * aura.u_auroraParams.z;
  let h = clamp(input.vUv.y, 0.0, 1.0);
  let ray1 = 0.5 + 0.5 * sin(input.vUv.x * 28.0 + t * 1.3 + sin(input.vUv.x * 7.0 - t * 0.5) * 2.0);
  let ray2 = 0.5 + 0.5 * sin(input.vUv.x * 64.0 - t * 0.85);
  let vertical = smoothstep(0.0, 0.16, h) * pow(max(1.0 - h, 0.0), 1.75);
  let edgeMask = smoothstep(0.0, 0.08, input.vUv.x) * (1.0 - smoothstep(0.92, 1.0, input.vUv.x));
  let energy = (0.45 + 0.35 * ray1 + 0.20 * ray2) * vertical * edgeMask;

  var col = mix(aura.u_auroraColorA.rgb, aura.u_auroraColorB.rgb, smoothstep(0.15, 0.55, h));
  col = mix(col, aura.u_auroraColorC.rgb, smoothstep(0.58, 0.96, h));
  return vec4<f32>(col * energy * aura.u_auroraParams.x, clamp(energy, 0.0, 1.0));
}
`;

const NEBULA_FRAG_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vDir;
in vec2 vUv;
out vec4 outColor;

float nbHash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float nbNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(nbHash31(i), nbHash31(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(nbHash31(i + vec3(0.0, 1.0, 0.0)), nbHash31(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(nbHash31(i + vec3(0.0, 0.0, 1.0)), nbHash31(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(nbHash31(i + vec3(0.0, 1.0, 1.0)), nbHash31(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

float nbFbm(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * nbNoise3(p);
    p = p * 2.03 + vec3(7.3, 11.1, 4.7);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float seed = u_nebulaParams.x;
  float milkyWay = u_nebulaParams.y;
  float starDensity = u_nebulaParams.z;
  float raymarched = u_nebulaParams.w;

  // Tilted galactic plane normal
  vec3 galNormal = normalize(vec3(0.28, 0.88, -0.38));
  float galDist = abs(dot(d, galNormal));
  float band = exp(-galDist * 4.8) * milkyWay;

  vec3 seedOff = vec3(seed * 0.13, seed * 0.29, seed * 0.07);
  vec3 warp = vec3(
    nbFbm(d * 2.2 + seedOff),
    nbFbm(d * 2.2 + seedOff + vec3(5.2, 1.3, 8.7)),
    nbFbm(d * 2.2 + seedOff + vec3(2.8, 9.1, 3.4))
  );

  float cloud1 = nbFbm(d * 2.8 + warp * 1.35 + seedOff);
  float cloud2 = nbFbm(d * 5.6 - warp * 0.95 + seedOff * 1.7);
  float dust = smoothstep(0.46, 0.78, nbFbm(d * 4.4 + seedOff * 2.3)) * exp(-galDist * 7.0);

  vec3 nebula = u_nebPrimary.rgb * smoothstep(0.32, 0.85, cloud1) * (0.4 + 0.9 * band)
    + u_nebSecondary.rgb * smoothstep(0.38, 0.88, cloud2) * (0.35 + 0.65 * band)
    + u_nebCore.rgb * pow(clamp(cloud1 * cloud2 * 1.5, 0.0, 1.0), 2.5) * band * (0.75 + 0.5 * raymarched);

  nebula = mix(nebula, u_nebDust.rgb, clamp(dust * 0.78, 0.0, 0.85));

  // Multi-band procedural pinpoint starfield (jittered radial Gaussian cores — never square voxel blocks)
  vec3 stars = vec3(0.0);
  for (int b = 0; b < 3; b++) {
    float fb = float(b);
    float scale = 95.0 + fb * 68.0;
    vec3 p = d * scale + seedOff * (8.0 + fb * 3.0);
    vec3 cell = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = nbHash31(cell + vec3(fb * 19.3));
    float thresh = 0.972 - clamp(starDensity, 0.0, 4.0) * 0.008;
    float starMask = smoothstep(thresh, 0.9995, h) * (1.0 - dust * 0.65);
    vec3 jitter = vec3(
      nbHash31(cell + vec3(1.7 + fb)),
      nbHash31(cell + vec3(5.3 + fb)),
      nbHash31(cell + vec3(9.1 + fb))
    ) * 0.52 - 0.26;
    float dist = length(f - jitter);
    float pinpoint = exp(-dist * dist * (84.0 + fb * 36.0));
    vec3 sCol = mix(vec3(0.70, 0.84, 1.0), vec3(1.0, 0.85, 0.64), nbHash31(cell + vec3(3.1)));
    stars += sCol * starMask * pinpoint * (2.6 - fb * 0.55);
  }

  outColor = vec4(max(nebula + stars, vec3(0.0)), 1.0);
}
`;

const NEBULA_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct SpaceSkyVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vDir: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

fn nbHash31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p = p + vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.x + p.y) * p.z);
}

fn nbNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(
      mix(nbHash31(i), nbHash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
      mix(nbHash31(i + vec3<f32>(0.0, 1.0, 0.0)), nbHash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(nbHash31(i + vec3<f32>(0.0, 0.0, 1.0)), nbHash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
      mix(nbHash31(i + vec3<f32>(0.0, 1.0, 1.0)), nbHash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

fn nbFbm(p0: vec3<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * nbNoise3(p);
    p = p * 2.03 + vec3<f32>(7.3, 11.1, 4.7);
    a = a * 0.5;
  }
  return s;
}

@fragment fn fs_main(input: SpaceSkyVertOut) -> @location(0) vec4<f32> {
  let d = normalize(input.vDir);
  let seed = aura.u_nebulaParams.x;
  let milkyWay = aura.u_nebulaParams.y;
  let starDensity = aura.u_nebulaParams.z;
  let raymarched = aura.u_nebulaParams.w;

  let galNormal = normalize(vec3<f32>(0.28, 0.88, -0.38));
  let galDist = abs(dot(d, galNormal));
  let band = exp(-galDist * 4.8) * milkyWay;

  let seedOff = vec3<f32>(seed * 0.13, seed * 0.29, seed * 0.07);
  let warp = vec3<f32>(
    nbFbm(d * 2.2 + seedOff),
    nbFbm(d * 2.2 + seedOff + vec3<f32>(5.2, 1.3, 8.7)),
    nbFbm(d * 2.2 + seedOff + vec3<f32>(2.8, 9.1, 3.4))
  );

  let cloud1 = nbFbm(d * 2.8 + warp * 1.35 + seedOff);
  let cloud2 = nbFbm(d * 5.6 - warp * 0.95 + seedOff * 1.7);
  let dust = smoothstep(0.46, 0.78, nbFbm(d * 4.4 + seedOff * 2.3)) * exp(-galDist * 7.0);

  var nebula = aura.u_nebPrimary.rgb * smoothstep(0.32, 0.85, cloud1) * (0.4 + 0.9 * band)
    + aura.u_nebSecondary.rgb * smoothstep(0.38, 0.88, cloud2) * (0.35 + 0.65 * band)
    + aura.u_nebCore.rgb * pow(clamp(cloud1 * cloud2 * 1.5, 0.0, 1.0), 2.5) * band * (0.75 + 0.5 * raymarched);

  nebula = mix(nebula, aura.u_nebDust.rgb, clamp(dust * 0.78, 0.0, 0.85));

  var stars = vec3<f32>(0.0);
  for (var b = 0; b < 3; b = b + 1) {
    let fb = f32(b);
    let scale = 95.0 + fb * 68.0;
    let p = d * scale + seedOff * (8.0 + fb * 3.0);
    let cell = floor(p);
    let f = fract(p) - vec3<f32>(0.5);
    let h = nbHash31(cell + vec3<f32>(fb * 19.3));
    let thresh = 0.972 - clamp(starDensity, 0.0, 4.0) * 0.008;
    let starMask = smoothstep(thresh, 0.9995, h) * (1.0 - dust * 0.65);
    let jitter = vec3<f32>(
      nbHash31(cell + vec3<f32>(1.7 + fb)),
      nbHash31(cell + vec3<f32>(5.3 + fb)),
      nbHash31(cell + vec3<f32>(9.1 + fb))
    ) * 0.52 - vec3<f32>(0.26);
    let dist = length(f - jitter);
    let pinpoint = exp(-(dist * dist) * (84.0 + fb * 36.0));
    let sCol = mix(vec3<f32>(0.70, 0.84, 1.0), vec3<f32>(1.0, 0.85, 0.64), nbHash31(cell + vec3<f32>(3.1)));
    stars = stars + sCol * starMask * pinpoint * (2.6 - fb * 0.55);
  }

  return vec4<f32>(max(nebula + stars, vec3<f32>(0.0)), 1.0);
}
`;

/**
 * Computes the matching linear RGB ground-reflection ambient tint emitted by the
 * aurora curtain at time `timeSeconds` so snow, water, and terrain reflect the sky.
 */
export function computeAuroraGroundTint(options: AuroraOptions = {}, timeSeconds = 0): [number, number, number] {
  const intensity = options.intensity ?? 1.35;
  const speed = options.speed ?? 1.0;
  const groundTint = options.groundTint ?? 0.45;
  assertFinite(intensity, "intensity");
  assertFinite(speed, "speed");
  assertFinite(groundTint, "groundTint");
  assertFinite(timeSeconds, "timeSeconds");
  if (intensity < 0) throw new RangeError("computeAuroraGroundTint: intensity must be >= 0.");
  if (groundTint < 0) throw new RangeError("computeAuroraGroundTint: groundTint must be >= 0.");

  const c0 = options.colors?.[0] ?? DEFAULT_AURORA_COLORS[0]!;
  const c1 = options.colors?.[1] ?? DEFAULT_AURORA_COLORS[1]!;
  const pulse = 0.82 + 0.18 * Math.sin(timeSeconds * speed * 0.9);
  const w = intensity * groundTint * 0.22 * pulse;
  return [
    (c0[0] * 0.72 + c1[0] * 0.28) * w,
    (c0[1] * 0.72 + c1[1] * 0.28) * w,
    (c0[2] * 0.72 + c1[2] * 0.28) * w
  ];
}

/** Builds dual GLSL ES 3.00 + WGSL shader spec for `sky.aurora(...)`. */
export function createAuroraShaderSpec(options: AuroraOptions = {}): SpaceSkyShaderSpec {
  const intensity = options.intensity ?? 1.35;
  const altitude = options.altitude ?? 110;
  const speed = options.speed ?? 1.0;
  const groundTint = options.groundTint ?? 0.45;
  const mode: AuroraMode = options.mode ?? "raymarched";
  assertFinite(intensity, "intensity");
  assertFinite(altitude, "altitude");
  assertFinite(speed, "speed");
  assertFinite(groundTint, "groundTint");
  if (intensity < 0 || intensity > 8) throw new RangeError("createAuroraShaderSpec: intensity must be in [0, 8].");
  if (altitude <= 0) throw new RangeError("createAuroraShaderSpec: altitude must be positive.");
  if (speed < 0) throw new RangeError("createAuroraShaderSpec: speed must be >= 0.");
  if (groundTint < 0 || groundTint > 2) throw new RangeError("createAuroraShaderSpec: groundTint must be in [0, 2].");
  if (mode !== "raymarched" && mode !== "ribbon") {
    throw new RangeError(`createAuroraShaderSpec: unknown mode "${String(mode)}". Expected raymarched | ribbon.`);
  }

  const c0 = options.colors?.[0] ?? DEFAULT_AURORA_COLORS[0]!;
  const c1 = options.colors?.[1] ?? DEFAULT_AURORA_COLORS[1]!;
  const c2 = options.colors?.[2] ?? DEFAULT_AURORA_COLORS[2]!;

  const uniforms: Readonly<Record<string, SpaceSkyUniformSpec>> = Object.freeze({
    u_auroraParams: Object.freeze({ type: "vec4", value: [intensity, altitude, speed, groundTint] }),
    u_auroraColorA: Object.freeze({ type: "vec4", value: [c0[0], c0[1], c0[2], 1.0] }),
    u_auroraColorB: Object.freeze({ type: "vec4", value: [c1[0], c1[1], c1[2], 1.0] }),
    u_auroraColorC: Object.freeze({ type: "vec4", value: [c2[0], c2[1], c2[2], 1.0] })
  });

  const fragGlsl = mode === "raymarched" ? AURORA_RAYMARCH_FRAG_GLSL : AURORA_RIBBON_FRAG_GLSL;
  const fragWgsl = mode === "raymarched" ? AURORA_RAYMARCH_FRAG_WGSL : AURORA_RIBBON_FRAG_WGSL;
  const glsl = Object.freeze({ vertex: SKY_VERTEX_GLSL, fragment: fragGlsl });
  const standaloneGlsl = wrapStandaloneGlsl(glsl, uniforms);
  const wgsl = Object.freeze({ vertex: SKY_VERTEX_WGSL, fragment: fragWgsl });

  return Object.freeze({
    id: mode === "raymarched" ? "sky-aurora-raymarched" : "sky-aurora-ribbon",
    glsl,
    standaloneGlsl,
    wgsl,
    uniforms,
    transparent: true,
    depthWrite: false,
    doubleSided: true,
    metadata: Object.freeze({
      intensity,
      altitude,
      speed,
      groundTint,
      mode,
      groundReflectionRgb: computeAuroraGroundTint(options, 0)
    })
  });
}

/** Builds dual GLSL ES 3.00 + WGSL shader spec for `sky.nebula(...)`. */
export function createNebulaShaderSpec(options: NebulaOptions = {}): SpaceSkyShaderSpec {
  const seed = options.seed ?? 42;
  const palette: NebulaPalette = options.palette ?? "carina";
  const milkyWay = options.milkyWay ?? 1.0;
  const starDensity = options.starDensity ?? 1.0;
  const mode: NebulaMode = options.mode ?? "raymarched";
  assertFinite(seed, "seed");
  assertFinite(milkyWay, "milkyWay");
  assertFinite(starDensity, "starDensity");
  if (!VALID_NEBULA_PALETTES.has(palette)) {
    throw new RangeError(
      `createNebulaShaderSpec: unknown palette "${String(palette)}". Expected carina | orion | crab | deep-violet.`
    );
  }
  if (milkyWay < 0 || milkyWay > 4) throw new RangeError("createNebulaShaderSpec: milkyWay must be in [0, 4].");
  if (starDensity < 0 || starDensity > 4) throw new RangeError("createNebulaShaderSpec: starDensity must be in [0, 4].");
  if (mode !== "baked" && mode !== "raymarched") {
    throw new RangeError(`createNebulaShaderSpec: unknown mode "${String(mode)}". Expected baked | raymarched.`);
  }

  const p = NEBULA_PALETTES[palette];
  const uniforms: Readonly<Record<string, SpaceSkyUniformSpec>> = Object.freeze({
    u_nebulaParams: Object.freeze({ type: "vec4", value: [seed, milkyWay, starDensity, mode === "raymarched" ? 1.0 : 0.0] }),
    u_nebPrimary: Object.freeze({ type: "vec4", value: [p.primaryEmission[0], p.primaryEmission[1], p.primaryEmission[2], 1.0] }),
    u_nebSecondary: Object.freeze({ type: "vec4", value: [p.secondaryEmission[0], p.secondaryEmission[1], p.secondaryEmission[2], 1.0] }),
    u_nebDust: Object.freeze({ type: "vec4", value: [p.dustAbsorption[0], p.dustAbsorption[1], p.dustAbsorption[2], 1.0] }),
    u_nebCore: Object.freeze({ type: "vec4", value: [p.coreGlow[0], p.coreGlow[1], p.coreGlow[2], 1.0] })
  });

  const glsl = Object.freeze({ vertex: SKY_VERTEX_GLSL, fragment: NEBULA_FRAG_GLSL });
  const standaloneGlsl = wrapStandaloneGlsl(glsl, uniforms);
  const wgsl = Object.freeze({ vertex: SKY_VERTEX_WGSL, fragment: NEBULA_FRAG_WGSL });

  return Object.freeze({
    id: "sky-nebula",
    glsl,
    standaloneGlsl,
    wgsl,
    uniforms,
    transparent: false,
    depthWrite: false,
    doubleSided: true,
    metadata: Object.freeze({ seed, palette, milkyWay, starDensity, mode })
  });
}

function cpuHash31(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function cpuNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(
    mix(
      mix(cpuHash31(ix, iy, iz), cpuHash31(ix + 1, iy, iz), ux),
      mix(cpuHash31(ix, iy + 1, iz), cpuHash31(ix + 1, iy + 1, iz), ux),
      uy
    ),
    mix(
      mix(cpuHash31(ix, iy, iz + 1), cpuHash31(ix + 1, iy, iz + 1), ux),
      mix(cpuHash31(ix, iy + 1, iz + 1), cpuHash31(ix + 1, iy + 1, iz + 1), ux),
      uy
    ),
    uz
  );
}

/** Deterministic CPU HDR equirectangular baker for `sky.nebula({ mode: "baked" })`. */
export function bakeNebulaEquirectangular(
  options: NebulaOptions & { readonly width?: number; readonly height?: number } = {}
): BakedNebulaEquirectangular {
  const palette: NebulaPalette = options.palette ?? "carina";
  if (!VALID_NEBULA_PALETTES.has(palette)) {
    throw new RangeError(`bakeNebulaEquirectangular: unknown palette "${String(palette)}".`);
  }
  const width = options.width ?? 64;
  const height = options.height ?? 32;
  if (!Number.isInteger(width) || width < 4 || !Number.isInteger(height) || height < 2) {
    throw new RangeError("bakeNebulaEquirectangular: width >= 4 and height >= 2 integers required.");
  }
  const seed = options.seed ?? 42;
  const milkyWay = options.milkyWay ?? 1.0;
  const starDensity = options.starDensity ?? 1.0;
  assertFinite(seed, "seed");
  assertFinite(milkyWay, "milkyWay");
  assertFinite(starDensity, "starDensity");

  const p = NEBULA_PALETTES[palette];
  const data = new Float32Array(width * height * 4);
  const gLen = Math.hypot(0.28, 0.88, -0.38);
  const gx = 0.28 / gLen;
  const gy = 0.88 / gLen;
  const gz = -0.38 / gLen;
  const sx = seed * 0.13;
  const sy = seed * 0.29;
  const sz = seed * 0.07;

  for (let y = 0; y < height; y += 1) {
    const theta = ((y + 0.5) / height) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let x = 0; x < width; x += 1) {
      const phi = ((x + 0.5) / width) * Math.PI * 2;
      const dx = sinT * Math.cos(phi);
      const dy = cosT;
      const dz = sinT * Math.sin(phi);
      const galDist = Math.abs(dx * gx + dy * gy + dz * gz);
      const band = Math.exp(-galDist * 4.8) * milkyWay;
      const c1 = cpuNoise3(dx * 2.8 + sx, dy * 2.8 + sy, dz * 2.8 + sz);
      const c2 = cpuNoise3(dx * 5.6 + sx * 1.7, dy * 5.6 + sy * 1.7, dz * 5.6 + sz * 1.7);
      const starHash = cpuHash31(Math.floor(dx * 60 + sx), Math.floor(dy * 60 + sy), Math.floor(dz * 60 + sz));
      const star = starHash > 0.992 - Math.min(4, Math.max(0, starDensity)) * 0.002 ? 1.5 : 0;
      const idx = (y * width + x) * 4;
      data[idx] = p.primaryEmission[0] * c1 * (0.4 + 0.8 * band) + p.secondaryEmission[0] * c2 * 0.35 + star;
      data[idx + 1] = p.primaryEmission[1] * c1 * (0.4 + 0.8 * band) + p.secondaryEmission[1] * c2 * 0.35 + star;
      data[idx + 2] = p.primaryEmission[2] * c1 * (0.4 + 0.8 * band) + p.secondaryEmission[2] * c2 * 0.35 + star;
      data[idx + 3] = 1.0;
    }
  }

  return Object.freeze({ width, height, palette, seed, data });
}
