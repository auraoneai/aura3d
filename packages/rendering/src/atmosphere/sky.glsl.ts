// PRD-07 P3 — sky background program (GLSL ES 3.00).
// Fragment mirrors the CPU evaluators in PreethamSky.ts / GradientSky.ts so
// `horizonRadiance` (CPU) and rendered pixels agree within f32 tolerance.

import { registerShaderChunk, type ShaderChunk } from "../contracts/program";
import type { SkyProgramDefines } from "./SkyEval";
import { PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL } from "./shaders/fog.glsl";
import { SKY_GRADIENT_GLOW_CAPACITY, SKY_GRADIENT_MID_CAPACITY } from "./GradientSky";

export const SKY_SHADER_MARKER = "aura3d.prd07.sky";

/** Where skyFragmentSource splices the §8.4 fog chunk (inside `#if SKY_FOG`). */
const SKY_FOG_CHUNK_SLOT = "// @a3d-prd07-sky-fog-chunk";

/** Clip z of the standard-depth far-plane sky triangle. */
export const SKY_STANDARD_CLIP_Z = 0.999999;

/**
 * Clip z that puts the sky triangle at the far plane of a depth convention:
 * standard 0.999999; reversed zero-to-one 1e-6 (far stores 0); reversed
 * minus-one-to-one -0.999999 (window depth (z + 1) / 2 is near 0).
 */
export function skyClipZ(convention: { readonly mode: string; readonly clipRange: string } | undefined): number {
  if (convention?.mode !== "reversed") return SKY_STANDARD_CLIP_Z;
  return convention.clipRange === "zero-to-one" ? 1e-6 : -SKY_STANDARD_CLIP_Z;
}

/** Shader literal for a sky clip z (exactly "0.999999" for standard depth). */
export function skyClipZLiteral(clipZ: number): string {
  return clipZ.toFixed(6);
}

const vert = (clipZ: number): string => `
// ${SKY_SHADER_MARKER} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, ${skyClipZLiteral(clipZ)}, 1.0); // at far plane
}
`;

const FRAG = `
// ${SKY_SHADER_MARKER} fragment
precision highp float;
uniform mat4 u_invViewProj;
uniform vec3 u_sunDirection;
uniform float u_sunE;
uniform float u_sunfade;
uniform vec3 u_betaR;
uniform vec3 u_betaM;
uniform float u_mieDirectionalG;
uniform vec3 u_zenith;
uniform vec3 u_horizon;
uniform vec3 u_ground;
uniform float u_exponent;
uniform float u_horizonGlow;
uniform float u_intensity;
uniform int u_bandCount;
uniform vec4 u_bandParams[4];  // xyz: elevationDeg, widthDeg, intensity
uniform vec3 u_bandColors[4];
uniform float u_showSunDisc;
uniform float u_time;
uniform float u_starDensity;
uniform float u_starIntensity;
uniform float u_cloudCoverage;
uniform float u_cloudDensity;
uniform float u_cloudElevation;
uniform vec2 u_cloudScaleSpeed;
uniform vec3 u_cloudTint;        // GU47 E-G: linear RGB cloud tint (clouds.color), white by default
uniform vec3 u_moonDirection;
uniform vec3 u_moonColor;
uniform float u_moonPhase;
uniform float u_moonIntensity;
uniform float u_moonAngularCos;  // cos(moon angular radius) for the disc

in vec2 v_clip;
layout(location=0) out vec4 o_color;

const float PI = 3.141592653589793238462643383279502884197169;
const float RAYLEIGH_ZENITH = 8.4E3;
const float MIE_ZENITH = 1.25E3;
const float SUN_ANGULAR_DIAMETER_COS = 0.999956676946448443553574619906976478926848692873900859324;
const float THREE_OVER_SIXTEEN_PI = 0.05968310365946075;
const float ONE_OVER_FOUR_PI = 0.07957747154594767;
const vec3 UP = vec3(0.0, 1.0, 0.0);

float rayleighPhase(float c) { return THREE_OVER_SIXTEEN_PI * (1.0 + c * c); }
float hgPhase(float c, float g) {
  float g2 = g * g;
  return ONE_OVER_FOUR_PI * ((1.0 - g2) / pow(1.0 - 2.0 * g * c + g2, 1.5));
}
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash2(i);
  float b = hash2(i + vec2(1.0, 0.0));
  float c = hash2(i + vec2(0.0, 1.0));
  float d = hash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * vnoise(p); p *= 2.0; a *= 0.5; }
  return v;
}

vec3 preetham(vec3 direction) {
  float zenithAngle = acos(max(0.0, dot(UP, direction)));
  float inverse = 1.0 / (cos(zenithAngle) + 0.15 * pow(93.885 - (zenithAngle * 180.0) / PI, -1.253));
  float sR = RAYLEIGH_ZENITH * inverse;
  float sM = MIE_ZENITH * inverse;
  vec3 Fex = exp(-(u_betaR * sR + u_betaM * sM));
  float cosTheta = dot(direction, u_sunDirection);
  float rP = rayleighPhase(cosTheta * 0.5 + 0.5);
  vec3 betaRTheta = u_betaR * rP;
  float mP = hgPhase(cosTheta, u_mieDirectionalG);
  vec3 betaMTheta = u_betaM * mP;
  vec3 ratio = (betaRTheta + betaMTheta) / (u_betaR + u_betaM);
  vec3 Lin = pow(max(vec3(0.0), u_sunE * ratio * (1.0 - Fex)), vec3(1.5));
  Lin *= mix(vec3(1.0), pow(max(vec3(0.0), u_sunE * ratio * Fex), vec3(0.5)),
             clamp(pow(1.0 - dot(UP, u_sunDirection), 5.0), 0.0, 1.0));
  vec3 L0 = vec3(0.1) * Fex;
  float sundisc = smoothstep(SUN_ANGULAR_DIAMETER_COS, SUN_ANGULAR_DIAMETER_COS + 0.00002, cosTheta) * u_showSunDisc;
  L0 += (u_sunE * 19000.0 * Fex) * sundisc;
  vec3 texColor = (Lin + L0) * 0.04 + vec3(0.0, 0.0003, 0.00075);
  if (direction.y < 0.0) {
    float t = clamp(-direction.y * 4.0, 0.0, 1.0);
    texColor = mix(texColor, u_ground * 0.04, t);
  }
  return texColor;
}

vec3 gradient(vec3 direction) {
  float y = direction.y;
  if (y >= 0.0) {
    float t = pow(clamp(y, 0.0, 1.0), 1.0 / u_exponent);
    float glow = u_horizonGlow * smoothstep(0.25, 0.0, abs(y));
    vec3 c = mix(u_horizon, u_zenith, t) + glow * u_horizon;
    float cdot = dot(direction, u_sunDirection);
    float disc = smoothstep(0.9995, 0.9999, cdot);
    float halo = pow(max(0.0, cdot), 350.0) * 0.6;
    c += vec3(disc * 40.0 + halo, disc * 36.0 + halo * 0.9, disc * 30.0 + halo * 0.7);
    if (u_bandCount > 0) {
      float elev = degrees(asin(clamp(y, -1.0, 1.0)));
      for (int i = 0; i < u_bandCount && i < 4; i++) {
        vec4 b = u_bandParams[i];
        float dy = elev - b.x;
        float w = exp(-(dy * dy) / (b.y * b.y * 0.5)) * b.z;
        c += u_bandColors[i] * w;
      }
    }
    return c * u_intensity;
  }
  float t = clamp(-y * 3.0, 0.0, 1.0);
  return mix(u_horizon, u_ground, t) * u_intensity;
}

#if MODEL_STYLIZED
// 5.7.0 stylised gradient (GradientSky.ts stylizedGradientBase is the CPU reference).
uniform vec4 u_sgShape;        // horizonHeight, horizonSharpness, groundBlend start, end
uniform vec4 u_sgZenith;       // zenithBlend start, end, mid band count, has sun
uniform vec3 u_sgMidColor[${SKY_GRADIENT_MID_CAPACITY}];
uniform vec4 u_sgMidRange[${SKY_GRADIENT_MID_CAPACITY}];  // x, y: blend start, end
uniform vec3 u_sgSunColor;     // linear, x sun intensity
uniform vec4 u_sgSunDisc;      // cos outer edge, cos inner edge, disc intensity, replace (1) or add (0)
uniform vec4 u_sgGlow[${SKY_GRADIENT_GLOW_CAPACITY}];     // x: exponent, y: intensity
uniform vec3 u_sgHazeColor;
uniform vec4 u_sgHaze;         // intensity, falloff, dither (0/1), unused

vec3 stylizedGradient(vec3 direction) {
  float u = (direction.y - u_sgShape.x) * u_sgShape.y;
  vec3 c = u_horizon;
  c = mix(c, u_ground, smoothstep(u_sgShape.z, u_sgShape.w, -u));
  int midCount = int(u_sgZenith.z + 0.5);
  for (int i = 0; i < ${SKY_GRADIENT_MID_CAPACITY}; i++) {
    if (i >= midCount) break;
    c = mix(c, u_sgMidColor[i], smoothstep(u_sgMidRange[i].x, u_sgMidRange[i].y, u));
  }
  c = mix(c, u_zenith, smoothstep(u_sgZenith.x, u_sgZenith.y, u));
  float haze = clamp(u_sgHaze.x * exp(-max(u, 0.0) * u_sgHaze.y), 0.0, 1.0);
  c = mix(c, u_sgHazeColor, haze);
  if (u_sgZenith.w > 0.5) {
    float cosA = dot(direction, u_sunDirection);
    float s = max(cosA, 0.0);
    float g = 0.0;
    for (int i = 0; i < ${SKY_GRADIENT_GLOW_CAPACITY}; i++) g += u_sgGlow[i].y * pow(s, u_sgGlow[i].x);
    c += u_sgSunColor * g;
    float disc = smoothstep(u_sgSunDisc.x, u_sgSunDisc.y, cosA);
    vec3 discColor = u_sgSunColor * u_sgSunDisc.z;
    c = u_sgSunDisc.w > 0.5 ? mix(c, discColor, disc) : c + discColor * disc;
  }
  if (u_bandCount > 0) {
    float elev = degrees(asin(clamp(direction.y, -1.0, 1.0)));
    for (int i = 0; i < u_bandCount && i < 4; i++) {
      vec4 b = u_bandParams[i];
      float dy = elev - b.x;
      float w = exp(-(dy * dy) / (b.y * b.y * 0.5)) * b.z;
      c += u_bandColors[i] * w;
    }
  }
  return c * u_intensity;
}

// About one display code value of triangular noise, applied in a gamma-2.2 display approximation.
vec3 stylizedDither(vec3 c) {
  float n = hash2(gl_FragCoord.xy) + hash2(gl_FragCoord.xy + vec2(17.13, 3.71)) - 1.0;
  vec3 display = pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  return pow(max(display + vec3(n / 255.0), vec3(0.0)), vec3(2.2));
}
#endif

vec3 moonDisc(vec3 direction) {
  float c = dot(direction, u_moonDirection);
  float disc = smoothstep(u_moonAngularCos, u_moonAngularCos + 0.00004, c);
  // Phase: 0/1 = new (dark), 0.5 = full. Lit fraction is 1 - |2p - 1|.
  float illumination = 1.0 - abs(2.0 * u_moonPhase - 1.0);
  return u_moonColor * u_moonIntensity * illumination * 6.0 * disc;
}

float starfield(vec3 direction) {
  if (u_starDensity <= 0.0) return 0.0;
  // Equirect cell hash; a cell holds one star when hash < density*0.01.
  float theta = acos(clamp(direction.y, -1.0, 1.0));
  float phi = atan(direction.z, direction.x);
  vec2 uv = vec2(phi / (2.0 * PI) + 0.5, theta / PI) * 512.0;
  vec2 cell = floor(uv);
  float h = hash2(cell);
  if (h > u_starDensity * 0.01) return 0.0;
  vec2 centre = cell + 0.5;
  float d = length((uv - centre) / 0.5);
  float star = smoothstep(0.5, 0.05, d);
  float mag = 0.25 + 0.75 * hash2(cell + 17.0);
  return star * mag * u_starIntensity;
}

#if SKY_FOG
// P4-T7 — fog on the background: apply §8.4 a3dApplyFog at backgroundDistance.
// A3D_PRD07_FOG_ENV_UNIFORMS is pre-defined so the chunk does not redeclare
// u_sunDirection (bound by this program already); we provide camera/sunColor.
uniform vec3 u_cameraPosition;
uniform vec3 u_sunColor;
uniform float u_fogBackgroundDistance;
${SKY_FOG_CHUNK_SLOT}
#endif

void main() {
  vec4 world4 = u_invViewProj * vec4(v_clip, 1.0, 1.0);
#if MODEL_STYLIZED
  // The view ray from the camera (a second point on the ray, clip z 0), not from the world origin: the far-plane
  // point alone tilts the sky by |camera| / far (about 1 degree for a camera 7 m out under a 400 m far plane).
  vec4 ray0 = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 direction = normalize(world4.xyz / world4.w - ray0.xyz / ray0.w);
#else
  vec3 direction = normalize(world4.xyz / world4.w);
#endif
  vec3 color = vec3(0.0);
#if MODEL_PREETHAM
  color = preetham(direction);
#elif MODEL_GRADIENT
  color = gradient(direction);
#elif MODEL_STYLIZED
  color = stylizedGradient(direction);
#elif MODEL_COLOR
  color = u_zenith;
#else
  color = vec3(0.0);
#endif
#if SKY_STARS
  // Stars shine where the sky is dark (sunfade low = night).
  color += vec3(starfield(direction)) * (1.0 - u_sunfade) * 2.0;
#endif
#if SKY_MOON
  color += moonDisc(direction) * (1.0 - u_sunfade);
#endif
#if SKY_CLOUDS
  if (direction.y > 0.0 && u_cloudCoverage > 0.0) {
    float elevation = mix(1.0, 0.1, u_cloudElevation);
    vec2 cloudUV = direction.xz / (direction.y * elevation) * u_cloudScaleSpeed.x;
    cloudUV += u_time * u_cloudScaleSpeed.y;
    float cloudNoise = fbm(cloudUV * 1000.0) + 0.5 * fbm(cloudUV * 2000.0 + 3.7);
    cloudNoise = cloudNoise * 0.5 + 0.5;
    float cloudMask = smoothstep(1.0 - u_cloudCoverage, 1.0 - u_cloudCoverage + 0.3, cloudNoise);
    cloudMask *= smoothstep(0.0, 0.1 + 0.2 * u_cloudElevation, direction.y);
    float sunInfluence = dot(direction, u_sunDirection) * 0.5 + 0.5;
    float daylight = max(0.0, u_sunDirection.y * 2.0);
#if MODEL_GRADIENT || MODEL_STYLIZED
    // GU47 E-G: a gradient sky has no sun irradiance (u_sunE = 0), which drew
    // its clouds black; light them from the gradient itself instead.
    vec3 cloudColor = mix(color, vec3(u_intensity), 0.6) * mix(0.55, 1.0, clamp(daylight, 0.0, 1.0));
#else
    vec3 cloudColor = mix(vec3(0.3), vec3(1.0), daylight);
    cloudColor = mix(cloudColor, color + vec3(1.0), sunInfluence * 0.5);
    cloudColor *= u_sunE * 0.00002;
#endif
    cloudColor *= u_cloudTint;
    color = mix(color, cloudColor, cloudMask * u_cloudDensity);
  }
#endif
#if SKY_FOG
  color = a3dApplyFog(color, u_cameraPosition + direction * u_fogBackgroundDistance);
#endif
#if MODEL_STYLIZED
  if (u_sgHaze.z > 0.5) color = stylizedDither(color);
#endif
  o_color = vec4(color, 1.0);
}
`;

function defines(d: SkyProgramDefines): string {
  // Every macro read by `#if` is defined (0/1): an undefined identifier in an
  // ESSL 3.00 `#if` is a compile error, which broke gradient/colour skies.
  return (
    `#define MODEL_PREETHAM ${d.model === "PREETHAM" ? 1 : 0}\n` +
    `#define MODEL_GRADIENT ${d.model === "GRADIENT" ? 1 : 0}\n` +
    `#define MODEL_STYLIZED ${d.model === "STYLIZED" ? 1 : 0}\n` +
    `#define MODEL_COLOR ${d.model === "COLOR" ? 1 : 0}\n` +
    `${d.stars ? "#define SKY_STARS 1\n" : "#define SKY_STARS 0\n"}` +
    `${d.clouds ? "#define SKY_CLOUDS 1\n" : "#define SKY_CLOUDS 0\n"}` +
    `${d.moon ? "#define SKY_MOON 1\n" : "#define SKY_MOON 0\n"}` +
    `${d.fog ? "#define SKY_FOG 1\n#define A3D_PRD07_FOG_ENV_UNIFORMS 1\n" : "#define SKY_FOG 0\n"}`
  );
}

export function skyVertexSource(clipZ: number = SKY_STANDARD_CLIP_Z): string {
  return `#version 300 es\n${vert(clipZ)}`;
}

export function skyFragmentSource(d: SkyProgramDefines): string {
  // The fog chunk is spliced into the SKY_FOG block, after this program's
  // precision statement and its camera/sun uniforms: prepended before FRAG
  // it hit "no default precision" and used u_cameraPosition before its
  // declaration, so every fogged sky failed to compile on WebGL2.
  return `#version 300 es\n${defines(d)}${FRAG.replace(SKY_FOG_CHUNK_SLOT, d.fog ? PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL : "")}`;
}

export const SKY_CHUNKS: readonly ShaderChunk[] = [
  { name: "a3d_prd07_sky_vertex", owner: "prd07", stage: "vertex", glsl: vert(SKY_STANDARD_CLIP_Z) },
  { name: "a3d_prd07_sky_fragment", owner: "prd07", stage: "fragment", glsl: FRAG }
];

export function registerSkyChunks(): void {
  for (const chunk of SKY_CHUNKS) {
    try {
      registerShaderChunk(chunk);
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith("SHADER_CHUNK_DUPLICATE"))) throw error;
    }
  }
}
