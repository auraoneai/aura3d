/**
 * Paired GLSL 300 es + WGSL custom materials for Aura Hoops 3D (`backend: "auto"` WebGPU + WebGL2 parity).
 *
 * Follows Aura3D 5.5.1 custom-shader contracts:
 *   - Never redeclare `spec.uniforms` in GLSL (injected by the engine prelude).
 *   - WGSL stages start with `/* @aura3d-bindings * /` via `wgslStage(...)`, read scalar/vector uniforms from
 *     `aura.u_<name>`, textures from `u_<name>Texture` / `u_<name>Sampler`, and wrap clip-space vertex output
 *     in `a3dRasterPosition(...)`.
 */
import type { AuraTextureMagFilter, AuraTextureMinFilter, AuraTextureWrapMode, material } from "@aura3d/engine";
import type { FlipbookAtlasSpec } from "@aura3d/engine/game";

declare module "@aura3d/engine" {
  interface AuraTextureDataOptions {
    readonly wrapS?: AuraTextureWrapMode | "clamp-to-edge";
    readonly wrapT?: AuraTextureWrapMode | "clamp-to-edge";
    readonly minFilter?: AuraTextureMinFilter;
    readonly magFilter?: AuraTextureMagFilter;
  }
}
import {
  WGSL_CLIP,
  WGSL_COLOR,
  WGSL_ENVIRONMENT_FOG,
  WGSL_INSTANCE_INPUTS,
  WGSL_MATH,
  WGSL_NOISE,
  WGSL_PBR_MICRO,
  wgslStage
} from "../../showcase-port-shared/wgsl-twins";

export type CustomMaterialSpec = Parameters<typeof material.custom>[0];

const STANDARD_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const STANDARD_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct HoopsVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> HoopsVarying {
  var out: HoopsVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean;
  const n = Number.parseInt(full, 16);
  const toLin = (byte: number): number => {
    const c = (byte & 0xff) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [toLin(n >> 16), toLin(n >> 8), toLin(n)];
}

export interface DualCourtSurfaceOptions {
  readonly baseHex: string;
  readonly accentHex: string;
  /** 0 = multi-lobe hardwood maple / composite planks, 1 = silica acrylic / blacktop asphalt, 2 = Voronoi wet puddle asphalt */
  readonly surfaceKind: 0 | 1 | 2;
  readonly roughness: number;
  readonly puddleStrength?: number;
  readonly sunDir?: readonly [number, number, number];
}

/**
 * Multi-lobe court surface shader (paired GLSL 300 es + WGSL):
 *   - `surfaceKind = 0`: staggered hardwood maple / composite planks with per-board grain variation and lacquer clearcoat sheen.
 *   - `surfaceKind = 1`: outdoor streetball silica-acrylic / micro-aggregate asphalt with subtle court wear and grazing Fresnel.
 *   - `surfaceKind = 2`: rain-slicked Voronoi micro-puddle mask + animated raindrop ripple normals (replaces deprecated `weather.wetGround`).
 */
export function dualCourtSurfaceSpec(options: DualCourtSurfaceOptions): CustomMaterialSpec {
  const baseColor = hexToLinearRgb(options.baseHex);
  const accentColor = hexToLinearRgb(options.accentHex);
  const sunDir = options.sunDir ?? [0.36, 0.84, 0.4];
  const puddleStrength = options.puddleStrength ?? (options.surfaceKind === 2 ? 0.76 : 0);

  const fragmentGlsl = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float voronoiPuddle(vec2 p) {
  vec2 g = floor(p);
  vec2 f = fract(p);
  float minDist = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 cell = g + o;
      vec2 jitter = vec2(h21(cell), h21(cell + vec2(19.7, 41.3)));
      vec2 r = o + 0.15 + 0.7 * jitter - f;
      minDist = min(minDist, dot(r, r));
    }
  }
  return sqrt(minDist);
}

void main() {
  vec2 wp = vWorld.xz;
  vec3 N = normalize(vNormal);
  vec3 albedo = baseColor;
  float rough = clamp(surfaceParams.y, 0.06, 0.96);
  float clearcoatWeight = 0.18;

  if (surfaceParams.x < 0.5) {
    // Staggered maple / composite planks (0.12 m wide x 1.55 m long)
    float plankRow = floor(wp.x / 0.12);
    float stagger = h21(vec2(plankRow, 3.1)) * 1.55;
    float plankCol = floor((wp.y + stagger) / 1.55);
    float boardId = h21(vec2(plankRow * 1.37, plankCol * 2.11));
    float fx = fract(wp.x / 0.12);
    float fy = fract((wp.y + stagger) / 1.55);
    float seam = smoothstep(0.0, 0.045, fx) * smoothstep(1.0, 0.955, fx)
               * smoothstep(0.0, 0.012, fy) * smoothstep(1.0, 0.988, fy);
    float fiber = vnoise(vec2(wp.x * 52.0, wp.y * 3.4 + boardId * 17.0));
    float tone = mix(0.86, 1.15, boardId) * mix(0.94, 1.06, fiber);
    albedo = mix(baseColor * tone, accentColor * 0.35, (1.0 - seam) * 0.42);
    albedo *= mix(0.82, 1.0, seam);
    rough = clamp(rough * mix(0.88, 1.08, boardId), 0.12, 0.55);
    clearcoatWeight = 0.62;
    N = normalize(N + vec3((fx - 0.5) * (1.0 - seam) * 0.24, 0.0, (fiber - 0.5) * 0.08));
  } else if (surfaceParams.x < 1.5) {
    // Outdoor silica-acrylic / streetball asphalt aggregate + subtle wear
    float grit = vnoise(wp * 16.0) * 0.65 + vnoise(wp * 43.0) * 0.35;
    float patchMask = vnoise(wp * 0.42 + vec2(4.2, -1.7));
    float crack = smoothstep(0.018, 0.0, abs(vnoise(wp * 0.85) - 0.5));
    albedo = baseColor * mix(0.9, 1.1, grit) * mix(0.93, 1.05, patchMask);
    albedo = mix(albedo, albedo * 0.68, crack * 0.35);
    rough = clamp(rough * mix(0.92, 1.06, grit), 0.22, 0.92);
    clearcoatWeight = clamp(1.0 - rough, 0.08, 0.45);
    N = normalize(N + vec3((grit - 0.5) * 0.1, 0.0, (patchMask - 0.5) * 0.07));
  } else {
    // Voronoi micro-puddle mask + animated raindrop ripple normals
    float grit = vnoise(wp * 18.0);
    float vCell = voronoiPuddle(wp * 0.38);
    float macro = vnoise(wp * 0.21 + vec2(2.7, 6.1));
    float puddle = smoothstep(0.62, 0.24, vCell * 0.78 + (1.0 - macro) * 0.34) * surfaceParams.z;
    vec2 rCell = floor(wp * 2.2);
    vec2 rLocal = fract(wp * 2.2) - 0.5;
    float rSeed = h21(rCell);
    float rPhase = fract(uTime * 1.35 + rSeed);
    float rDist = length(rLocal);
    float ring = sin((rDist - rPhase * 0.46) * 46.0) * exp(-rDist * 7.5) * (1.0 - rPhase) * puddle;
    vec2 rGrad = normalize(rLocal + vec2(1e-4)) * ring * 0.14;
    N = normalize(vec3(rGrad.x + (grit - 0.5) * 0.05 * (1.0 - puddle), 1.0, rGrad.y + (grit - 0.5) * 0.05 * (1.0 - puddle)));
    albedo = mix(baseColor * mix(0.92, 1.08, grit), baseColor * 0.56 + accentColor * 0.08, puddle);
    rough = mix(clamp(surfaceParams.y, 0.26, 0.72), 0.045, puddle);
    clearcoatWeight = mix(0.24, 0.94, puddle);
  }

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = max(dot(N, V), 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float fresnel = 0.04 + 0.96 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 5.0);
  float a = max(rough * rough, 0.003);
  float a2 = a * a;
  float denom = (ndoth * ndoth) * (a2 - 1.0) + 1.0;
  float ggx = a2 / max(3.14159265 * denom * denom, 1e-5);
  float spec = min(ggx * fresnel * clearcoatWeight * 0.38, 2.2);
  vec3 bounce = mix(baseColor * 0.45, accentColor * 0.42 + vec3(0.18, 0.22, 0.3), 0.5);
  vec3 lit = albedo * (0.38 + 0.68 * ndotl) + bounce * (fresnel * clearcoatWeight * 0.42) + vec3(1.0, 0.97, 0.92) * spec;
  a3dWriteSsrMaterial(N, vWorld, mix(rough, rough * 0.55, clearcoatWeight));
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_PBR_MICRO, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
fn hoopsVoronoiPuddle(p: vec2<f32>) -> f32 {
  let g = floor(p);
  let f = fract(p);
  var minDist = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let o = vec2<f32>(f32(x), f32(y));
      let cell = g + o;
      let jitter = vec2<f32>(a3dHash21(cell), a3dHash21(cell + vec2<f32>(19.7, 41.3)));
      let r = o + vec2<f32>(0.15) + 0.7 * jitter - f;
      minDist = min(minDist, dot(r, r));
    }
  }
  return sqrt(minDist);
}

@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let wp = vWorld.xz;
  var N = normalize(vNormal);
  var albedo = aura.u_baseColor;
  var rough = clamp(aura.u_surfaceParams.y, 0.06, 0.96);
  var clearcoatWeight = 0.18;

  if (aura.u_surfaceParams.x < 0.5) {
    let plankRow = floor(wp.x / 0.12);
    let stagger = a3dHash21(vec2<f32>(plankRow, 3.1)) * 1.55;
    let plankCol = floor((wp.y + stagger) / 1.55);
    let boardId = a3dHash21(vec2<f32>(plankRow * 1.37, plankCol * 2.11));
    let fx = fract(wp.x / 0.12);
    let fy = fract((wp.y + stagger) / 1.55);
    let seam = smoothstep(0.0, 0.045, fx) * (1.0 - smoothstep(0.955, 1.0, fx))
             * smoothstep(0.0, 0.012, fy) * (1.0 - smoothstep(0.988, 1.0, fy));
    let fiber = a3dValueNoise2(vec2<f32>(wp.x * 52.0, wp.y * 3.4 + boardId * 17.0));
    let tone = mix(0.86, 1.15, boardId) * mix(0.94, 1.06, fiber);
    albedo = mix(aura.u_baseColor * tone, aura.u_accentColor * 0.35, (1.0 - seam) * 0.42);
    albedo = albedo * mix(0.82, 1.0, seam);
    rough = clamp(rough * mix(0.88, 1.08, boardId), 0.12, 0.55);
    clearcoatWeight = 0.62;
    N = normalize(N + vec3<f32>((fx - 0.5) * (1.0 - seam) * 0.24, 0.0, (fiber - 0.5) * 0.08));
  } else if (aura.u_surfaceParams.x < 1.5) {
    let grit = a3dValueNoise2(wp * 16.0) * 0.65 + a3dValueNoise2(wp * 43.0) * 0.35;
    let patchMask = a3dValueNoise2(wp * 0.42 + vec2<f32>(4.2, -1.7));
    let crack = 1.0 - smoothstep(0.0, 0.018, abs(a3dValueNoise2(wp * 0.85) - 0.5));
    albedo = aura.u_baseColor * mix(0.9, 1.1, grit) * mix(0.93, 1.05, patchMask);
    albedo = mix(albedo, albedo * 0.68, crack * 0.35);
    rough = clamp(rough * mix(0.92, 1.06, grit), 0.22, 0.92);
    clearcoatWeight = clamp(1.0 - rough, 0.08, 0.45);
    N = normalize(N + vec3<f32>((grit - 0.5) * 0.1, 0.0, (patchMask - 0.5) * 0.07));
  } else {
    let grit = a3dValueNoise2(wp * 18.0);
    let vCell = hoopsVoronoiPuddle(wp * 0.38);
    let macroNoise = a3dValueNoise2(wp * 0.21 + vec2<f32>(2.7, 6.1));
    let puddle = (1.0 - smoothstep(0.24, 0.62, vCell * 0.78 + (1.0 - macroNoise) * 0.34)) * aura.u_surfaceParams.z;
    let rCell = floor(wp * 2.2);
    let rLocal = fract(wp * 2.2) - vec2<f32>(0.5);
    let rSeed = a3dHash21(rCell);
    let rPhase = fract(aura.u_time * 1.35 + rSeed);
    let rDist = length(rLocal);
    let ring = sin((rDist - rPhase * 0.46) * 46.0) * exp(-rDist * 7.5) * (1.0 - rPhase) * puddle;
    let rGrad = normalize(rLocal + vec2<f32>(1e-4, 1e-4)) * ring * 0.14;
    N = normalize(vec3<f32>(rGrad.x + (grit - 0.5) * 0.05 * (1.0 - puddle), 1.0, rGrad.y + (grit - 0.5) * 0.05 * (1.0 - puddle)));
    albedo = mix(aura.u_baseColor * mix(0.92, 1.08, grit), aura.u_baseColor * 0.56 + aura.u_accentColor * 0.08, puddle);
    rough = mix(clamp(aura.u_surfaceParams.y, 0.26, 0.72), 0.045, puddle);
    clearcoatWeight = mix(0.24, 0.94, puddle);
  }

  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = a3dSafeNormalize3(aura.u_sunDir, vec3<f32>(0.0, 1.0, 0.0));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = max(dot(N, V), 0.0);
  let ndoth = max(dot(N, H), 0.0);
  let fresnel = a3dFresnelSchlick(ndotv, vec3<f32>(0.04)).x;
  let ggx = a3dGgxDistribution(ndoth, rough);
  let spec = min(ggx * fresnel * clearcoatWeight * 0.38, 2.2);
  let bounce = mix(aura.u_baseColor * 0.45, aura.u_accentColor * 0.42 + vec3<f32>(0.18, 0.22, 0.3), 0.5);
  let lit = albedo * (0.38 + 0.68 * ndotl) + bounce * (fresnel * clearcoatWeight * 0.42) + vec3<f32>(1.0, 0.97, 0.92) * spec;
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  a3dWriteSsrMaterial(N, vWorld, mix(rough, rough * 0.55, clearcoatWeight));
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      baseColor: { type: "color3", value: baseColor },
      accentColor: { type: "color3", value: accentColor },
      sunDir: { type: "vec3", value: [...sunDir] },
      surfaceParams: { type: "vec3", value: [options.surfaceKind, options.roughness, puddleStrength] }
    },
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL vertex-whipping & derivative-antialiased (`fwidth`) diamond woven swish net shader.
 * Driven per frame via `handle.setUniform("swishState", [uSwishImpulse, gameTime])`.
 */
export function dualSwishNetSpec(chainTone = false): CustomMaterialSpec {
  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  float hang = clamp(0.5 - position.y, 0.0, 1.0);
  float taper = mix(1.0, 0.66, smoothstep(0.0, 0.92, hang));
  float impulse = clamp(swishState.x, 0.0, 1.5);
  float phase = swishState.y * 21.0 - hang * 5.2;
  float flare = impulse * sin(hang * 3.14159265) * (0.34 + 0.16 * sin(phase));
  float swayX = impulse * sin(swishState.y * 17.0 + hang * 4.0) * hang * 0.11;
  float swayZ = impulse * cos(swishState.y * 14.0 + hang * 3.5) * hang * 0.09;
  vec3 pos = position;
  pos.xz *= (taper + flare);
  pos.x += swayX;
  pos.z += swayZ;
  pos.y += impulse * hang * 0.14;
  vWorld = (modelMatrix * vec4(pos, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(pos, 1.0);
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct NetVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> NetVarying {
  var out: NetVarying;
  out.vUv = a_uv;
  let hang = clamp(0.5 - a_position.y, 0.0, 1.0);
  let taper = mix(1.0, 0.66, smoothstep(0.0, 0.92, hang));
  let impulse = clamp(aura.u_swishState.x, 0.0, 1.5);
  let phase = aura.u_swishState.y * 21.0 - hang * 5.2;
  let flare = impulse * sin(hang * 3.14159265) * (0.34 + 0.16 * sin(phase));
  let swayX = impulse * sin(aura.u_swishState.y * 17.0 + hang * 4.0) * hang * 0.11;
  let swayZ = impulse * cos(aura.u_swishState.y * 14.0 + hang * 3.5) * hang * 0.09;
  var pos = a_position;
  let radial = taper + flare;
  pos.x = pos.x * radial + swayX;
  pos.z = pos.z * radial + swayZ;
  pos.y = pos.y + impulse * hang * 0.14;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(pos, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(pos, 1.0));
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 g = vec2(vUv.x * 12.0, vUv.y * 5.5);
  float d1 = abs(fract(g.x + g.y) - 0.5);
  float d2 = abs(fract(g.x - g.y) - 0.5);
  float d = min(d1, d2);
  float fw = max(fwidth(d), 0.015);
  if (abs(vNormal.y) > 0.96) discard;
  float cord = 1.0 - smoothstep(0.075 - fw, 0.095 + fw, d);
  float rimLoops = 1.0 - smoothstep(0.04, 0.09, 1.0 - vUv.y);
  float fringe = (1.0 - smoothstep(0.0, 0.12, vUv.y)) * (0.55 + 0.45 * step(0.35, fract(vUv.x * 24.0)));
  float alpha = clamp(max(cord, max(rimLoops * 0.75, fringe * 0.82)), 0.0, 0.95);
  if (alpha < 0.04) discard;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float grazing = pow(1.0 - abs(dot(N, V)), 2.2);
  float knot = exp(-d * 18.0) * 0.22;
  vec3 col = cordColor * (0.76 + 0.24 * vUv.y + knot) + vec3(0.95, 0.97, 1.0) * (grazing * 0.1 + swishState.x * 0.04);
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let g = vec2<f32>(vUv.x * 12.0, vUv.y * 5.5);
  let d1 = abs(fract(g.x + g.y) - 0.5);
  let d2 = abs(fract(g.x - g.y) - 0.5);
  let d = min(d1, d2);
  let fw = max(fwidth(d), 0.015);
  if (abs(vNormal.y) > 0.96) { discard; }
  let cord = 1.0 - smoothstep(0.075 - fw, 0.095 + fw, d);
  let rimLoops = 1.0 - smoothstep(0.04, 0.09, 1.0 - vUv.y);
  let fringe = (1.0 - smoothstep(0.0, 0.12, vUv.y)) * (0.55 + 0.45 * step(0.35, fract(vUv.x * 24.0)));
  let alpha = clamp(max(cord, max(rimLoops * 0.75, fringe * 0.82)), 0.0, 0.95);
  if (alpha < 0.04) { discard; }
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let grazing = a3dPow(1.0 - abs(dot(N, V)), 2.2);
  let knot = exp(-d * 18.0) * 0.22;
  let col = aura.u_cordColor * (0.76 + 0.24 * vUv.y + knot) + vec3<f32>(0.95, 0.97, 1.0) * (grazing * 0.1 + aura.u_swishState.x * 0.04);
  return vec4<f32>(col, alpha);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      cordColor: { type: "color3", value: chainTone ? [0.22, 0.235, 0.255] : [0.91, 0.9, 0.86] },
      swishState: { type: "vec2", value: [0, 0] }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/**
 * Paired GLSL 300 es + WGSL derivative-filtered (`fwidth`) galvanized diamond chain-link cage fencing shader.
 */
export function dualChainLinkFenceSpec(tintHex = "#8a9199"): CustomMaterialSpec {
  const steelColor = hexToLinearRgb(tintHex);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 cell = vec2((vWorld.x + vWorld.z) * 5.8, vWorld.y * 5.8);
  float d = min(abs(fract(cell.x + cell.y) - 0.5), abs(fract(cell.x - cell.y) - 0.5));
  float fw = clamp(fwidth(d), 0.015, 0.24);
  // Distance-aware coverage keeps far fence spans silky instead of aliasing into moire
  float wire = mix(1.0 - smoothstep(0.065 - fw, 0.085 + fw, d), 0.22, smoothstep(0.08, 0.24, fw));
  float topRail = 1.0 - smoothstep(0.025, 0.045, abs(vUv.y - 0.985));
  float midRail = 1.0 - smoothstep(0.018, 0.032, abs(vUv.y - 0.52));
  float alpha = clamp(max(wire * 0.72, max(topRail, midRail) * 0.92), 0.0, 0.94);
  if (alpha < 0.035) discard;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float spec = pow(1.0 - abs(dot(N, V)), 3.0) * 0.35;
  vec3 col = steelColor * (0.68 + 0.32 * vUv.y) + vec3(0.85, 0.9, 0.96) * spec;
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let cell = vec2<f32>((vWorld.x + vWorld.z) * 5.8, vWorld.y * 5.8);
  let d = min(abs(fract(cell.x + cell.y) - 0.5), abs(fract(cell.x - cell.y) - 0.5));
  let fw = clamp(fwidth(d), 0.015, 0.24);
  let wire = mix(1.0 - smoothstep(0.065 - fw, 0.085 + fw, d), 0.22, smoothstep(0.08, 0.24, fw));
  let topRail = 1.0 - smoothstep(0.025, 0.045, abs(vUv.y - 0.985));
  let midRail = 1.0 - smoothstep(0.018, 0.032, abs(vUv.y - 0.52));
  let alpha = clamp(max(wire * 0.72, max(topRail, midRail) * 0.92), 0.0, 0.94);
  if (alpha < 0.035) { discard; }
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let spec = a3dPow(1.0 - abs(dot(N, V)), 3.0) * 0.35;
  let col = aura.u_steelColor * (0.68 + 0.32 * vUv.y) + vec3<f32>(0.85, 0.9, 0.96) * spec;
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, alpha);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      steelColor: { type: "color3", value: steelColor }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL 8x4 sprite-sheet flipbook card shader driven by `createFlipbookAtlas("sparks")`.
 * `burstState = [frameIndex (0..31), opacity (0..1), intensityBoost, 0]`.
 */
export function dualFlipbookBurstSpec(atlas: FlipbookAtlasSpec, additive = true): CustomMaterialSpec {
  const cols = atlas.columns;
  const rows = atlas.rows;
  const maxFrame = (cols * rows - 1).toFixed(1);
  const colsF = cols.toFixed(1);
  const rowsF = rows.toFixed(1);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  float fi = clamp(floor(burstState.x), 0.0, ${maxFrame});
  float col = mod(fi, ${colsF});
  float row = floor(fi / ${colsF});
  vec2 cellUv = (vec2(col, row) + clamp(vUv, 0.02, 0.98)) / vec2(${colsF}, ${rowsF});
  vec4 tex = texture(sheet, cellUv);
  float a = tex.a * clamp(burstState.y, 0.0, 1.0);
  if (a < 0.005) discard;
  vec3 rgb = srgbToLin(tex.rgb) * max(burstState.z, 0.2);
  outColor = vec4(rgb, a);
}`;

  const fragmentWgsl = wgslStage([WGSL_COLOR], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let fi = clamp(floor(aura.u_burstState.x), 0.0, ${maxFrame});
  let col = fi - ${colsF} * floor(fi / ${colsF});
  let row = floor(fi / ${colsF});
  let cellUv = (vec2<f32>(col, row) + clamp(vUv, vec2<f32>(0.02), vec2<f32>(0.98))) / vec2<f32>(${colsF}, ${rowsF});
  let tex = textureSample(u_sheetTexture, u_sheetSampler, cellUv);
  let a = tex.a * clamp(aura.u_burstState.y, 0.0, 1.0);
  if (a < 0.005) { discard; }
  let rgb = a3dSrgbToLinear(tex.rgb) * max(aura.u_burstState.z, 0.2);
  return vec4<f32>(rgb, a);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      sheet: { type: "texture2d", value: atlas.texture },
      burstState: { type: "vec4", value: [0, 0, 1.5, 0] }
    },
    transparent: true,
    depthWrite: false,
    blending: additive ? "additive" : "normal",
    side: "double"
  };
}

/**
 * Paired GLSL 300 es + WGSL instanced Harlem brownstone / urban masonry walk-up facade shader.
 * Replaces flat uniform apartment boxes with coursed running-bond brick, limestone floor belt courses,
 * subtle mortar relief, warm street-level bounce, and environment fog.
 */
export function dualBrownstoneFacadeSpec(wallHex: string, isNight: boolean): CustomMaterialSpec {
  const wallColor = hexToLinearRgb(wallHex);
  const mortarColor: [number, number, number] = isNight ? [0.06, 0.045, 0.04] : [0.38, 0.35, 0.31];
  const corniceColor: [number, number, number] = isNight ? [0.18, 0.13, 0.1] : [0.68, 0.63, 0.56];

  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out vec3 vInstOrigin;
void main() {
  vUv = uv;
  mat4 inst = instanceMatrix;
  vec4 w = modelMatrix * inst * vec4(position, 1.0);
  vWorld = w.xyz;
  vInstOrigin = (modelMatrix * vec4(inst[3].xyz, 1.0)).xyz;
  vNormal = normalize(normalMatrix * (mat3(inst) * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct FacadeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vInstOrigin: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  ${WGSL_INSTANCE_INPUTS}
) -> FacadeVarying {
  var out: FacadeVarying;
  out.vUv = a_uv;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let w = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  out.vWorld = w.xyz;
  out.vInstOrigin = (aura.u_modelMatrix * vec4<f32>(a_instanceMatrix3.xyz, 1.0)).xyz;
  let instN = (inst * vec4<f32>(a_normal, 0.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, instN));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in vec3 vInstOrigin;
out vec4 outColor;
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float bSeed = h21(floor(vInstOrigin.xz * 0.15));
  // World-space coursed brickwork across vertical facades (zero UV stretching)
  float horiz = abs(N.x) > abs(N.z) ? vWorld.z : vWorld.x;
  vec2 brickUv = vec2(horiz * 2.1, vWorld.y * 4.4);
  float rowIdx = floor(brickUv.y);
  float shift = mod(rowIdx, 2.0) * 0.5;
  vec2 cell = vec2(brickUv.x + shift, brickUv.y);
  vec2 cellId = floor(cell);
  vec2 f = fract(cell);
  float fw = clamp(max(fwidth(cell.x), fwidth(cell.y)), 0.01, 0.4);
  float mortarX = smoothstep(0.04, 0.04 + fw * 0.9, f.x) * (1.0 - smoothstep(0.96 - fw * 0.9, 0.96, f.x));
  float mortarY = smoothstep(0.08, 0.08 + fw * 0.9, f.y) * (1.0 - smoothstep(0.92 - fw * 0.9, 0.92, f.y));
  float brickMask = mix(mortarX * mortarY, 0.85, smoothstep(0.18, 0.42, fw));

  // Per-building & per-brick brownstone tonal variety + subtle weathering
  float brickTone = mix(0.78, 1.24, h21(cellId + vec2(bSeed * 31.0, 7.0)));
  float bldgTint = mix(0.76, 1.28, bSeed);
  float weather = vnoise(vec2(horiz * 0.18, vWorld.y * 0.22 + bSeed * 13.0));
  vec3 brownstone = wallColor * vec3(bldgTint, mix(0.84, 1.14, fract(bSeed * 3.7)), mix(0.82, 1.08, fract(bSeed * 7.1)));
  vec3 brickCol = mix(mortarColor, brownstone * brickTone * mix(0.84, 1.08, weather), brickMask);

  // Horizontal limestone belt courses every 3.2 m storey + stone base plinth
  float floorBand = fract((vWorld.y - 0.15) / 3.2);
  float belt = 1.0 - smoothstep(0.025, 0.075, min(floorBand, 1.0 - floorBand));
  float plinth = 1.0 - smoothstep(1.2, 1.8, vWorld.y);
  float roofCap = step(0.65, abs(N.y));
  vec3 albedo = mix(brickCol, corniceColor * mix(0.88, 1.06, weather), clamp(max(belt * 0.72, max(plinth * 0.55, roofCap * 0.8)), 0.0, 1.0));

  // Golden-hour / twilight directional + warm Harlem streetlamp uplight bounce
  vec3 L = normalize(vec3(0.38, 0.64, 0.66));
  float ndotl = max(dot(N, L), 0.0);
  float streetBounce = exp(-max(vWorld.y, 0.0) * 0.11) * (1.0 - roofCap);
  vec3 hemi = mix(vec3(0.11, 0.09, 0.12), vec3(0.28, 0.34, 0.52), 0.5 * N.y + 0.5);
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0) * 0.18;
  vec3 lit = albedo * (hemi * (nightMode > 0.5 ? 0.55 : 0.92) + vec3(1.0, 0.84, 0.66) * (ndotl * (nightMode > 0.5 ? 0.52 : 0.95)))
           + albedo * vec3(1.0, 0.62, 0.28) * (streetBounce * (nightMode > 0.5 ? 0.42 : 0.12))
           + vec3(0.75, 0.56, 0.42) * rim * (nightMode > 0.5 ? 0.5 : 0.25);
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vInstOrigin: vec3<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let bSeed = a3dHash21(floor(vInstOrigin.xz * 0.15));
  let horiz = select(vWorld.x, vWorld.z, abs(N.x) > abs(N.z));
  let brickUv = vec2<f32>(horiz * 2.1, vWorld.y * 4.4);
  let rowIdx = floor(brickUv.y);
  let shift = a3dModF(rowIdx, 2.0) * 0.5;
  let cell = vec2<f32>(brickUv.x + shift, brickUv.y);
  let cellId = floor(cell);
  let f = fract(cell);
  let fw = clamp(max(fwidth(cell.x), fwidth(cell.y)), 0.01, 0.4);
  let mortarX = smoothstep(0.04, 0.04 + fw * 0.9, f.x) * (1.0 - smoothstep(0.96 - fw * 0.9, 0.96, f.x));
  let mortarY = smoothstep(0.08, 0.08 + fw * 0.9, f.y) * (1.0 - smoothstep(0.92 - fw * 0.9, 0.92, f.y));
  let brickMask = mix(mortarX * mortarY, 0.85, smoothstep(0.18, 0.42, fw));

  let brickTone = mix(0.78, 1.24, a3dHash21(cellId + vec2<f32>(bSeed * 31.0, 7.0)));
  let bldgTint = mix(0.76, 1.28, bSeed);
  let weather = a3dValueNoise2(vec2<f32>(horiz * 0.18, vWorld.y * 0.22 + bSeed * 13.0));
  let brownstone = aura.u_wallColor * vec3<f32>(bldgTint, mix(0.84, 1.14, fract(bSeed * 3.7)), mix(0.82, 1.08, fract(bSeed * 7.1)));
  let brickCol = mix(aura.u_mortarColor, brownstone * brickTone * mix(0.84, 1.08, weather), brickMask);

  let floorBand = fract((vWorld.y - 0.15) / 3.2);
  let belt = 1.0 - smoothstep(0.025, 0.075, min(floorBand, 1.0 - floorBand));
  let plinth = 1.0 - smoothstep(1.2, 1.8, vWorld.y);
  let roofCap = step(0.65, abs(N.y));
  let albedo = mix(brickCol, aura.u_corniceColor * mix(0.88, 1.06, weather), clamp(max(belt * 0.72, max(plinth * 0.55, roofCap * 0.8)), 0.0, 1.0));

  let L = normalize(vec3<f32>(0.38, 0.64, 0.66));
  let ndotl = max(dot(N, L), 0.0);
  let streetBounce = exp(-max(vWorld.y, 0.0) * 0.11) * (1.0 - roofCap);
  let hemi = mix(vec3<f32>(0.11, 0.09, 0.12), vec3<f32>(0.28, 0.34, 0.52), 0.5 * N.y + 0.5);
  let rim = a3dPow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0) * 0.18;
  let isNightF = aura.u_nightMode;
  let lit = albedo * (hemi * mix(0.92, 0.55, isNightF) + vec3<f32>(1.0, 0.84, 0.66) * (ndotl * mix(0.95, 0.52, isNightF)))
          + albedo * vec3<f32>(1.0, 0.62, 0.28) * (streetBounce * mix(0.12, 0.42, isNightF))
          + vec3<f32>(0.75, 0.56, 0.42) * rim * mix(0.25, 0.5, isNightF);
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      wallColor: { type: "color3", value: wallColor },
      mortarColor: { type: "color3", value: mortarColor },
      corniceColor: { type: "color3", value: corniceColor },
      nightMode: { type: "f32", value: isNight ? 1 : 0 }
    },
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL 3D ray-box parallax Harlem brownstone apartment interior window shader.
 * Replaces flat yellow square window stickers with deep virtual rooms (walls, ceiling fixture glow,
 * back-wall bookshelf/art silhouettes, partial blinds/curtains, multi-pane sash mullions & glass Fresnel).
 */
export function dualParallaxApartmentWindowSpec(windowHex: string, isLit: boolean, isNight: boolean): CustomMaterialSpec {
  const windowColor = hexToLinearRgb(windowHex);

  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out vec3 vInstOrigin;
void main() {
  vUv = uv;
  mat4 inst = instanceMatrix;
  vec4 w = modelMatrix * inst * vec4(position, 1.0);
  vWorld = w.xyz;
  vInstOrigin = (modelMatrix * vec4(inst[3].xyz, 1.0)).xyz;
  vNormal = normalize(normalMatrix * (mat3(inst) * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WinVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vInstOrigin: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  ${WGSL_INSTANCE_INPUTS}
) -> WinVarying {
  var out: WinVarying;
  out.vUv = a_uv;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let w = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  out.vWorld = w.xyz;
  out.vInstOrigin = (aura.u_modelMatrix * vec4<f32>(a_instanceMatrix3.xyz, 1.0)).xyz;
  let instN = (inst * vec4<f32>(a_normal, 0.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, instN));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in vec3 vInstOrigin;
out vec4 outColor;
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  // Build local tangent basis for the window pane facing the court
  vec3 upRef = abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  // Per-apartment deterministic seed from world position of the window instance
  float r1 = h21(vInstOrigin.xz * 0.73 + vec2(vInstOrigin.y * 1.19, 3.7));
  float r2 = h21(vInstOrigin.xy * 1.31 + vec2(vInstOrigin.z * 0.59, 17.3));
  float r3 = h21(vInstOrigin.yz * 0.91 + vec2(vInstOrigin.x * 1.47, 41.1));

  // Raycast into virtual 3D room box: x,y in [-1, 1], depth z in [0, roomDepth]
  vec3 rd = vec3(dot(-V, T), dot(-V, B), -max(abs(dot(V, N)), 0.18));
  vec2 p0 = vUv * 2.0 - 1.0;
  float roomDepth = mix(1.45, 2.25, r1);
  float tx = (sign(rd.x) - p0.x) / (abs(rd.x) > 1e-4 ? rd.x : 1e-4);
  float ty = (sign(rd.y) - p0.y) / (abs(rd.y) > 1e-4 ? rd.y : 1e-4);
  float tz = -roomDepth / rd.z;
  float tHit = min(min(max(tx, 0.001), max(ty, 0.001)), tz);
  vec3 hit = vec3(p0, 0.0) + rd * tHit;
  float depthFrac = clamp(-hit.z / roomDepth, 0.0, 1.0);

  // Distinct Harlem brownstone apartment lighting palettes (warm tungsten, amber study, soft cream, rare cool TV glow)
  vec3 warmLamp = mix(vec3(1.0, 0.64, 0.28), vec3(1.0, 0.86, 0.58), r2);
  vec3 coolTv = vec3(0.42, 0.68, 1.0) * (0.85 + 0.15 * sin(uTime * 3.8 + r1 * 19.0));
  vec3 roomTint = r3 > 0.86 ? coolTv : mix(windowColor * 1.25, warmLamp, 0.65);

  // Identify surface hit: ceiling, floor, side wall, or back wall with framed art / doorway / shelf depth
  vec3 wallCol = mix(vec3(0.62, 0.48, 0.36), vec3(0.38, 0.34, 0.30), r2);
  vec3 interior = wallCol * roomTint;
  if (abs(hit.y) > 0.96) {
    if (hit.y > 0.0) {
      // Ceiling with central warm pendant light halo
      float lampDist = length(vec2(hit.x, hit.z + roomDepth * 0.55));
      float lampCore = exp(-lampDist * lampDist * 5.5);
      interior = roomTint * (0.55 + lampCore * 1.65);
    } else {
      // Hardwood apartment floor catching warm lamp bounce
      interior = wallCol * roomTint * 0.42;
    }
  } else if (abs(hit.z + roomDepth) < 0.08) {
    // Back wall with framed art / bookshelf / interior doorway silhouette
    float shelf = step(0.15, abs(hit.x - (r1 - 0.5) * 0.8)) * step(-0.15, hit.y) * step(hit.y, 0.55);
    float door = step(abs(hit.x - (r2 - 0.5) * 0.9), 0.28) * step(hit.y, 0.48);
    float backTone = mix(0.68, 0.42, max(door * 0.65, (1.0 - shelf) * 0.25));
    interior = wallCol * roomTint * backTone;
  } else {
    // Side walls with soft vertical falloff from ceiling fixture
    float sideGrad = mix(0.46, 0.88, clamp(hit.y * 0.5 + 0.5, 0.0, 1.0));
    interior = wallCol * roomTint * sideGrad;
  }
  // Depth attenuation & soft warm interior gradient
  interior *= mix(1.08, 0.62, depthFrac) * mix(0.72, 1.32, r1);

  // Venetian blinds / pulled shade on upper portion of selected windows
  float blindDrop = mix(0.12, 0.52, r2);
  float inBlind = step(1.0 - blindDrop, vUv.y);
  float slat = 0.55 + 0.45 * sin(vUv.y * 92.0);
  interior = mix(interior, interior * (0.28 + 0.22 * slat), inBlind * step(0.35, r3));

  // Side curtains framing occasional lit windows
  float curtainEdge = max(1.0 - smoothstep(0.08, 0.2, vUv.x), smoothstep(0.8, 0.92, vUv.x));
  interior = mix(interior, interior * 0.34, curtainEdge * step(0.45, r1));

  // Dark glass / unlit rooms keep subtle dim twilight interior silhouette + sky Fresnel reflection
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = 0.06 + 0.94 * pow(1.0 - ndv, 4.0);
  vec3 skyRef = nightMode > 0.5
    ? mix(vec3(0.07, 0.11, 0.20), vec3(0.26, 0.22, 0.18), 0.35)
    : mix(vec3(0.32, 0.48, 0.72), vec3(0.75, 0.82, 0.92), clamp(vUv.y, 0.0, 1.0));
  vec3 roomResult = litMode > 0.5
    ? interior * 1.18 + skyRef * (fresnel * 0.26)
    : interior * (nightMode > 0.5 ? 0.09 : 0.14) + skyRef * (0.24 + fresnel * 0.65);

  // Multi-pane Harlem double-hung sash frame + horizontal meeting rail + vertical muntin
  float frameOuter = max(
    max(1.0 - smoothstep(0.055, 0.08, vUv.x), smoothstep(0.92, 0.945, vUv.x)),
    max(1.0 - smoothstep(0.045, 0.07, vUv.y), smoothstep(0.93, 0.955, vUv.y))
  );
  float meetingRail = 1.0 - smoothstep(0.018, 0.036, abs(vUv.y - 0.52));
  float muntin = 1.0 - smoothstep(0.012, 0.026, abs(vUv.x - 0.5));
  float sashMask = clamp(max(frameOuter, max(meetingRail, muntin * 0.85)), 0.0, 1.0);
  vec3 sashCol = nightMode > 0.5 ? vec3(0.055, 0.042, 0.038) : vec3(0.26, 0.27, 0.29);

  vec3 col = mix(roomResult, sashCol, sashMask);
  outColor = vec4(col, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
fn winH21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vInstOrigin: vec3<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.9);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  let r1 = winH21(vInstOrigin.xz * 0.73 + vec2<f32>(vInstOrigin.y * 1.19, 3.7));
  let r2 = winH21(vInstOrigin.xy * 1.31 + vec2<f32>(vInstOrigin.z * 0.59, 17.3));
  let r3 = winH21(vInstOrigin.yz * 0.91 + vec2<f32>(vInstOrigin.x * 1.47, 41.1));

  let rd = vec3<f32>(dot(-V, T), dot(-V, B), -max(abs(dot(V, N)), 0.18));
  let p0 = vUv * 2.0 - vec2<f32>(1.0);
  let roomDepth = mix(1.45, 2.25, r1);
  let rdx = select(1e-4, rd.x, abs(rd.x) > 1e-4);
  let rdy = select(1e-4, rd.y, abs(rd.y) > 1e-4);
  let tx = (sign(rd.x) - p0.x) / rdx;
  let ty = (sign(rd.y) - p0.y) / rdy;
  let tz = -roomDepth / rd.z;
  let tHit = min(min(max(tx, 0.001), max(ty, 0.001)), tz);
  let hit = vec3<f32>(p0, 0.0) + rd * tHit;
  let depthFrac = clamp(-hit.z / roomDepth, 0.0, 1.0);

  let warmLamp = mix(vec3<f32>(1.0, 0.64, 0.28), vec3<f32>(1.0, 0.86, 0.58), r2);
  let coolTv = vec3<f32>(0.42, 0.68, 1.0) * (0.85 + 0.15 * sin(aura.u_time * 3.8 + r1 * 19.0));
  let roomTint = select(mix(aura.u_windowColor * 1.25, warmLamp, 0.65), coolTv, r3 > 0.86);

  let wallCol = mix(vec3<f32>(0.62, 0.48, 0.36), vec3<f32>(0.38, 0.34, 0.30), r2);
  var interior = wallCol * roomTint;
  if (abs(hit.y) > 0.96) {
    if (hit.y > 0.0) {
      let lampDist = length(vec2<f32>(hit.x, hit.z + roomDepth * 0.55));
      let lampCore = exp(-lampDist * lampDist * 5.5);
      interior = roomTint * (0.55 + lampCore * 1.65);
    } else {
      interior = wallCol * roomTint * 0.42;
    }
  } else if (abs(hit.z + roomDepth) < 0.08) {
    let shelf = step(0.15, abs(hit.x - (r1 - 0.5) * 0.8)) * step(-0.15, hit.y) * step(hit.y, 0.55);
    let door = step(abs(hit.x - (r2 - 0.5) * 0.9), 0.28) * step(hit.y, 0.48);
    let backTone = mix(0.68, 0.42, max(door * 0.65, (1.0 - shelf) * 0.25));
    interior = wallCol * roomTint * backTone;
  } else {
    let sideGrad = mix(0.46, 0.88, clamp(hit.y * 0.5 + 0.5, 0.0, 1.0));
    interior = wallCol * roomTint * sideGrad;
  }
  interior = interior * mix(1.08, 0.62, depthFrac) * mix(0.72, 1.32, r1);

  let blindDrop = mix(0.12, 0.52, r2);
  let inBlind = step(1.0 - blindDrop, vUv.y);
  let slat = 0.55 + 0.45 * sin(vUv.y * 92.0);
  interior = mix(interior, interior * (0.28 + 0.22 * slat), inBlind * step(0.35, r3));

  let curtainEdge = max(1.0 - smoothstep(0.08, 0.2, vUv.x), smoothstep(0.8, 0.92, vUv.x));
  interior = mix(interior, interior * 0.34, curtainEdge * step(0.45, r1));

  let ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let fresnel = 0.06 + 0.94 * a3dPow(1.0 - ndv, 4.0);
  let skyRef = select(
    mix(vec3<f32>(0.32, 0.48, 0.72), vec3<f32>(0.75, 0.82, 0.92), clamp(vUv.y, 0.0, 1.0)),
    mix(vec3<f32>(0.07, 0.11, 0.20), vec3<f32>(0.26, 0.22, 0.18), 0.35),
    aura.u_nightMode > 0.5
  );
  let roomResult = select(
    interior * select(0.14, 0.09, aura.u_nightMode > 0.5) + skyRef * (0.24 + fresnel * 0.65),
    interior * 1.18 + skyRef * (fresnel * 0.26),
    aura.u_litMode > 0.5
  );

  let frameOuter = max(
    max(1.0 - smoothstep(0.055, 0.08, vUv.x), smoothstep(0.92, 0.945, vUv.x)),
    max(1.0 - smoothstep(0.045, 0.07, vUv.y), smoothstep(0.93, 0.955, vUv.y))
  );
  let meetingRail = 1.0 - smoothstep(0.018, 0.036, abs(vUv.y - 0.52));
  let muntin = 1.0 - smoothstep(0.012, 0.026, abs(vUv.x - 0.5));
  let sashMask = clamp(max(frameOuter, max(meetingRail, muntin * 0.85)), 0.0, 1.0);
  let sashCol = select(vec3<f32>(0.26, 0.27, 0.29), vec3<f32>(0.055, 0.042, 0.038), aura.u_nightMode > 0.5);

  let col = mix(roomResult, sashCol, sashMask);
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      windowColor: { type: "color3", value: windowColor },
      litMode: { type: "f32", value: isLit ? 1 : 0 },
      nightMode: { type: "f32", value: isNight ? 1 : 0 }
    },
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL glowing urban courtside LED / neon signage shader for Rucker Park.
 * Dark anodized cabinet with glowing amber-orange / cyan tube perimeter, animated equalizer chevron pulse,
 * and anti-aliased SMD LED dot matrix that reflects crisply across the SSR hardwood floor.
 */
export function dualUrbanCourtSignSpec(primaryHex = "#ff8c24", accentHex = "#39d7ff"): CustomMaterialSpec {
  const primaryColor = hexToLinearRgb(primaryHex);
  const accentColor = hexToLinearRgb(accentHex);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  float isFront = step(0.45, abs(N.z) + abs(N.x) * 0.5);
  float edgeX = min(vUv.x, 1.0 - vUv.x);
  float edgeY = min(vUv.y, 1.0 - vUv.y);
  float bezel = smoothstep(0.035, 0.06, edgeX) * smoothstep(0.06, 0.10, edgeY);
  float borderGlow = (1.0 - smoothstep(0.0, 0.045, abs(edgeX - 0.055))) * step(0.055, edgeY)
                   + (1.0 - smoothstep(0.0, 0.055, abs(edgeY - 0.085))) * step(0.04, edgeX);
  borderGlow = clamp(borderGlow, 0.0, 1.0);

  // Animated Harlem streetball diagonal equalizer chevrons + rhythmic neon pulse
  float slide = vUv.x * 5.0 - uTime * 0.85;
  float diag = abs(fract(slide + (vUv.y - 0.5) * 0.8) - 0.5) * 2.0;
  float chevron = smoothstep(0.66, 0.94, diag);
  float bars = step(0.22, fract(vUv.x * 16.0)) * smoothstep(0.18, 0.82, 0.5 + 0.5 * sin(vUv.x * 11.0 - uTime * 2.4));
  float centerBand = 1.0 - smoothstep(0.18, 0.34, abs(vUv.y - 0.5));
  float pulse = 0.88 + 0.12 * sin(uTime * 3.1 + vWorld.x * 0.3);

  // Derivative-safe LED pixel grid
  vec2 ledUv = vec2(vUv.x * 48.0, vUv.y * 16.0);
  float fw = max(fwidth(ledUv.x), fwidth(ledUv.y));
  float dotMask = mix(1.0 - smoothstep(0.26, 0.46, length(fract(ledUv) - 0.5)), 0.88, clamp(fw * 0.85, 0.0, 1.0));

  vec3 panelBase = vec3(0.025, 0.03, 0.048);
  vec3 graphic = primaryColor * (chevron * 1.45 * centerBand + borderGlow * 1.85) * pulse
               + accentColor * (bars * (1.0 - centerBand * 0.65) * 1.15);
  vec3 face = (panelBase + graphic * dotMask) * bezel + primaryColor * (borderGlow * 1.65);
  vec3 housing = vec3(0.04, 0.045, 0.055);
  outColor = vec4(mix(housing, face, isFront), 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let isFront = step(0.45, abs(N.z) + abs(N.x) * 0.5);
  let edgeX = min(vUv.x, 1.0 - vUv.x);
  let edgeY = min(vUv.y, 1.0 - vUv.y);
  let bezel = smoothstep(0.035, 0.06, edgeX) * smoothstep(0.06, 0.10, edgeY);
  let borderGlow = clamp(
    (1.0 - smoothstep(0.0, 0.045, abs(edgeX - 0.055))) * step(0.055, edgeY)
    + (1.0 - smoothstep(0.0, 0.055, abs(edgeY - 0.085))) * step(0.04, edgeX),
    0.0, 1.0
  );

  let slide = vUv.x * 5.0 - aura.u_time * 0.85;
  let diag = abs(fract(slide + (vUv.y - 0.5) * 0.8) - 0.5) * 2.0;
  let chevron = smoothstep(0.66, 0.94, diag);
  let bars = step(0.22, fract(vUv.x * 16.0)) * smoothstep(0.18, 0.82, 0.5 + 0.5 * sin(vUv.x * 11.0 - aura.u_time * 2.4));
  let centerBand = 1.0 - smoothstep(0.18, 0.34, abs(vUv.y - 0.5));
  let pulse = 0.88 + 0.12 * sin(aura.u_time * 3.1 + vWorld.x * 0.3);

  let ledUv = vec2<f32>(vUv.x * 48.0, vUv.y * 16.0);
  let fw = max(fwidth(ledUv.x), fwidth(ledUv.y));
  let dotMask = mix(1.0 - smoothstep(0.26, 0.46, length(fract(ledUv) - vec2<f32>(0.5))), 0.88, clamp(fw * 0.85, 0.0, 1.0));

  let panelBase = vec3<f32>(0.025, 0.03, 0.048);
  let graphic = aura.u_primaryColor * (chevron * 1.45 * centerBand + borderGlow * 1.85) * pulse
              + aura.u_accentColor * (bars * (1.0 - centerBand * 0.65) * 1.15);
  let face = (panelBase + graphic * dotMask) * bezel + aura.u_primaryColor * (borderGlow * 1.65);
  let housing = vec3<f32>(0.04, 0.045, 0.055);
  let col = mix(housing, face, isFront);
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      primaryColor: { type: "color3", value: primaryColor },
      accentColor: { type: "color3", value: accentColor }
    },
    fog: true
  };
}

/**
 * Paired GLSL 300 es + WGSL GPU-animated cheering bleacher spectator shader (`instances.custom` compatible).
 * Anchors feet to the bleacher riser (`position.y <= 0.10`) while animating per-seat rhythmic bobbing,
 * side-to-side sway, wave progression, and amplified score-cheer jumps via `cheerStrength` uniform.
 */
export function dualCheeringSpectatorSpec(roughness = 0.72, specStrength = 0.12, light = 1): CustomMaterialSpec {
  const vertexGlsl = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec3 vInstColor;
out float vHeight;
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  mat4 inst = instanceMatrix;
  vec3 origin = inst[3].xyz;
  float seed = h21(origin.xz * 1.37 + vec2(origin.y * 2.1, 5.3));
  float phase = seed * 6.2831853 + origin.x * 0.32 + origin.z * 0.28;
  float upper = smoothstep(0.10, 0.55, position.y);
  float torso = smoothstep(0.45, 1.35, position.y);
  float energy = clamp(0.28 + cheerStrength * 0.92, 0.15, 1.35);

  float freq = mix(2.3, 5.8, seed) * mix(1.0, 1.55, cheerStrength);
  float bounce = abs(sin(uTime * freq + phase)) * (0.045 + 0.135 * cheerStrength) * upper;
  float wave = sin(uTime * 2.1 - (origin.x + origin.z) * 0.22) * 0.032 * upper * energy;
  float swayX = sin(uTime * (1.7 + seed * 1.4) + phase) * (0.03 + 0.045 * cheerStrength) * torso;
  float leanZ = cos(uTime * (2.1 + seed) + phase * 0.7) * (0.022 + 0.035 * cheerStrength) * torso;

  vec3 pos = position;
  pos.y += bounce + max(wave, 0.0);
  pos.x += swayX;
  pos.z += leanZ;

  vec4 w = modelMatrix * inst * vec4(pos, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(normalMatrix * (mat3(inst) * normal));
  vInstColor = instanceColor.rgb;
  vHeight = clamp(position.y / 1.7, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

  const vertexWgsl = wgslStage([WGSL_CLIP], /* wgsl */ `
struct CrowdVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vInstColor: vec3<f32>,
  @location(3) vHeight: f32,
};
fn crowdH21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  ${WGSL_INSTANCE_INPUTS},
  @location(12) a_instanceColor: vec4<f32>
) -> CrowdVarying {
  var out: CrowdVarying;
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let origin = a_instanceMatrix3.xyz;
  let seed = crowdH21(origin.xz * 1.37 + vec2<f32>(origin.y * 2.1, 5.3));
  let phase = seed * 6.2831853 + origin.x * 0.32 + origin.z * 0.28;
  let upper = smoothstep(0.10, 0.55, a_position.y);
  let torso = smoothstep(0.45, 1.35, a_position.y);
  let cheer = aura.u_cheerStrength;
  let energy = clamp(0.28 + cheer * 0.92, 0.15, 1.35);

  let freq = mix(2.3, 5.8, seed) * mix(1.0, 1.55, cheer);
  let bounce = abs(sin(aura.u_time * freq + phase)) * (0.045 + 0.135 * cheer) * upper;
  let wave = sin(aura.u_time * 2.1 - (origin.x + origin.z) * 0.22) * 0.032 * upper * energy;
  let swayX = sin(aura.u_time * (1.7 + seed * 1.4) + phase) * (0.03 + 0.045 * cheer) * torso;
  let leanZ = cos(aura.u_time * (2.1 + seed) + phase * 0.7) * (0.022 + 0.035 * cheer) * torso;

  let pos = vec3<f32>(a_position.x + swayX, a_position.y + bounce + max(wave, 0.0), a_position.z + leanZ);
  let w = aura.u_modelMatrix * inst * vec4<f32>(pos, 1.0);
  out.vWorld = w.xyz;
  let instN = (inst * vec4<f32>(a_normal, 0.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, instN));
  out.vInstColor = a_instanceColor.rgb;
  out.vHeight = clamp(a_position.y / 1.7, 0.0, 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vInstColor;
in float vHeight;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(vec3(0.32, 0.78, 0.54));
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float ndoth = max(dot(N, H), 0.0);
  float ao = mix(0.68, 1.06, vHeight);
  vec3 hemi = mix(vec3(0.18, 0.16, 0.19), vec3(0.68, 0.74, 0.86), 0.5 * N.y + 0.5);
  float spec = pow(ndoth, mix(10.0, 44.0, 1.0 - matParams.x)) * matParams.y;
  float rim = pow(1.0 - ndotv, 3.0) * 0.16;
  vec3 lit = vInstColor * (hemi * 0.55 + vec3(1.0, 0.92, 0.82) * (0.78 * ndotl)) * ao
           + vec3(1.0, 0.94, 0.86) * spec
           + mix(vInstColor, vec3(0.95, 0.85, 0.72), 0.45) * rim;
  outColor = vec4(lit * crowdLight, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vInstColor: vec3<f32>,
  @location(3) vHeight: f32,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = normalize(vec3<f32>(0.32, 0.78, 0.54));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));
  let ndotl = max(dot(N, L), 0.0);
  let ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let ndoth = max(dot(N, H), 0.0);
  let ao = mix(0.68, 1.06, vHeight);
  let hemi = mix(vec3<f32>(0.18, 0.16, 0.19), vec3<f32>(0.68, 0.74, 0.86), 0.5 * N.y + 0.5);
  let spec = a3dPow(ndoth, mix(10.0, 44.0, 1.0 - aura.u_matParams.x)) * aura.u_matParams.y;
  let rim = a3dPow(1.0 - ndotv, 3.0) * 0.16;
  let lit = vInstColor * (hemi * 0.55 + vec3<f32>(1.0, 0.92, 0.82) * (0.78 * ndotl)) * ao
          + vec3<f32>(1.0, 0.94, 0.86) * spec
          + mix(vInstColor, vec3<f32>(0.95, 0.85, 0.72), 0.45) * rim;
  let fogged = a3dApplyEnvironmentFog(lit * aura.u_crowdLight, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: vertexGlsl, fragment: fragmentGlsl },
    wgsl: { vertex: vertexWgsl, fragment: fragmentWgsl },
    uniforms: {
      cheerStrength: { type: "f32", value: 0.25 },
      crowdLight: { type: "f32", value: light },
      matParams: { type: "vec2", value: [roughness, specStrength] }
    },
    fog: true
  };
}
