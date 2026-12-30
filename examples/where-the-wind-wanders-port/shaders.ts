/**
 * GLSL 300 es for the port. Every program shares one lighting model measured from the original's
 * rig (warm key from (-35, 60, 28), hemisphere sky #e5f2cf over ground #395730, exp2 fog #b8d0bd at
 * density 0.0045) and writes linear HDR; the engine's ACES output stage (exposure 1.16 in the
 * original) does the tone mapping, so every surface rolls off the same way.
 *
 *   WIND_*      grass tufts, flowers, ferns, reeds and shrubs: alpha-cut crossed cards that sway
 *   PAINT_*     the painted ground: brush strokes, flower speckle, baked tree and building shadows
 *   SEA_*       water: shallow-to-deep colour, fresnel sky, foam lines, glitter
 *   SKY_*       gradient, painted clouds, sun
 *   PROP_*      merged scenery (trees, cottage, windmill, fences, jetty, bell): procedural wood,
 *               plaster, tiles, bark, leaves from per-vertex `kind` and metre uvs
 *   TRAVELLER_* the walker: limbs swing in the vertex shader from a gait phase
 *   GLOW_/MOTE_ billboards: letter and bell halos, drifting pollen
 *   HAZE_/SHAFT_ ground mist ribbons and light shafts
 *   BLOB_*      the traveller's contact shadow
 */

import { TURF_AO, TURF_CALM_GLSL } from "./phoneView";
import { WHITE_WATER_GLSL } from "./whiteWater";
import { CLOUD_GLSL, WIND_GLSL } from "./wind";

const PLAYER_FADE = /* glsl */ `
bool playerFade(vec3 world) {
  float t = smoothstep(1.7, 3.6, distance(world.xz, playerPos.xz));
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return t < ign;
}
`;

/**
 * GU47 WW47-L1: the light is no longer hard-coded. `sunDir`, `sunCol`, `sunGain`, `skyCol`, `gndCol`, `fogCol`,
 * `fogDensity`, `fogHeight` and `cloudShadowAmt` are spec uniforms (`daylightUniforms()` in world.ts) written every
 * frame from the daylight driver (daylight.ts), so the painted surfaces and the engine sun share one key.
 * A fragment that includes `<a3d_shadow>` before COMMON receives the engine sun's shadow when its spec sets `defines: { WIND_SUN_SHADOW: 1 }` (the engine preprocessor resolves `#ifdef` from the spec defines only, not from `#define` lines in the source).
 */
export const COMMON = /* glsl */ `
#include <a3d_fog>
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.3, 9.1); a *= 0.5; }
  return s / 0.9375;
}

${WIND_GLSL}
${CLOUD_GLSL}
/** The share of the sun reaching a ground point: the engine sun shadow (when received) times the drifting cloud shadow. */
#ifdef WIND_HERO_SHADOW
/**
 * GU47 phase 4: the traveller's cast shadow on the meadow and the ground, traced in the shader. The ray from a surface
 * point toward the sun is tested against a 2.5 m tapered column standing at playerPos (feet), at half weight on top of the
 * engine shadow the hero GLB casts, plus a soft contact pool
 * under the feet. heroShadowAmt is 0 in the 4.6 look and Low quality.
 */
float heroShadow(vec3 w) {
  if (heroShadowAmt <= 0.0 || sunDir.y < 0.05) return 1.0;
  vec3 sd = normalize(sunDir);
  float s0 = max(0.0, (playerPos.y + 0.1 - w.y) / sd.y);
  float s1 = max(0.0, (playerPos.y + 2.5 - w.y) / sd.y);
  vec2 a = w.xz + sd.xz * s0, b = w.xz + sd.xz * s1;
  vec2 pa = playerPos.xz - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
  float r = mix(0.46, 0.3, h);
  float body = (1.0 - smoothstep(r * 0.5, r * 1.4, length(pa - ba * h))) * step(w.y, playerPos.y + 2.3);
  vec2 f = w.xz - playerPos.xz;
  float contact = exp(-dot(f, f) / 0.45) * 0.6;
  return 1.0 - heroShadowAmt * clamp(max(body * 0.45, contact), 0.0, 1.0);
}
/** A soft ambient contact pool under the traveller's feet (darkens the sky fill too, so the figure sits on the ground). */
float heroContact(vec3 w) {
  vec2 f = w.xz - playerPos.xz;
  return heroShadowAmt * 0.5 * exp(-dot(f, f) / 0.8) * step(w.y, playerPos.y + 0.9);
}
#endif
float sunVisibility(vec3 world, vec3 n) {
  float clouds = 1.0 - cloudShadowAmt * cloudCover(world.xz, windTime);
#ifdef WIND_HERO_SHADOW
  clouds *= heroShadow(world);
#endif
#ifdef WIND_SUN_SHADOW
  return clouds * a3dSunShadowAuto(world, n);
#else
  return clouds;
#endif
}

vec3 lightSurface(vec3 albedo, vec3 n, float ao, float wrap, float sss, vec3 view, vec3 world) {
  float ndl = dot(n, sunDir);
  float lam = clamp((ndl + wrap) / (1.0 + wrap), 0.0, 1.0);
  float vis = sunVisibility(world, n);
  vec3 shadowPocket = mix(vec3(0.76, 0.82, 1.12), vec3(1.0), clamp(vis * 0.72 + lam * 0.28, 0.0, 1.0));
  vec3 hemi = mix(gndCol, skyCol, n.y * 0.5 + 0.5) * 0.72 * shadowPocket;
  vec3 sun = sunCol * sunGain * lam * vis;
  float back = sss * pow(clamp(dot(-view, sunDir), 0.0, 1.0), 2.2) * 0.92 * vis;
  return albedo * (hemi * ao + sun * mix(1.0, ao, 0.65) + sunCol * back);
}

bool nearFade(vec3 world, float d0, float d1) {
  float t = smoothstep(d0, d1, distance(cameraPosition, world));
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return t < ign;
}

vec3 applyFog(vec3 c, vec3 world, float scale) {
  vec3 toFrag = world - cameraPosition;
  float d = length(toFrag);
  vec3 rayDir = toFrag / max(d, 1e-4);
  float dScaled = d * scale;
  float dFog = max(0.0, dScaled - 92.0);
  float f = smoothstep(92.0, 360.0, dScaled) * (1.0 - exp(-pow(fogDensity * dFog * 1.25, 2.0)));
  float sunScatter = pow(max(dot(rayDir, sunDir), 0.0), 4.0) * 0.42;
  vec3 aerial = mix(fogCol, mix(fogCol, sunCol * 0.94, 0.55), sunScatter);
  c = mix(c, aerial, clamp(f, 0.0, 0.74));
  // WW47-S3: low fog pooling over the far sea beyond 96 m at golden hour and dusk; 0 at midday
  return a3dFogHeight(c, mix(aerial, sunCol, 0.20), max(0.0, d - 96.0), world.y, 0.0, 0.012 * fogHeight * scale, -0.55, 0.9, 0.45 * fogHeight);
}
`;

/* ---------------------------------------------------------------- foliage cards */

export const WIND_VERTEX = /* glsl */ `
attribute vec3 tint;
attribute float sway;
attribute float phase;
attribute float kind;
out vec3 vTint;
out vec2 vUv;
out vec3 vWorld;
out float vKind;
out float vPhase;
out float vGust;
${WIND_GLSL}
void main() {
  vTint = tint;
  vUv = uv;
  vKind = kind;
  vPhase = phase;
  vec3 p = position;
  float gust = 0.55 + 0.45 * sin(windTime * 0.31 + position.x * 0.045 + position.z * 0.03);
  // WW47-S2: the signature gust band rolls downwind (wind.ts); gustAmt 0 keeps the 4.6 sway (?look=original)
  float band = windGustBand(position.xz, windTime);
  vGust = band * gustAmt;
  gust = mix(gust, gust * (0.55 + 0.45 * windGust(position.xz, windTime)), gustAmt);
  float w = windTime * 1.7 + phase + position.x * 0.12;
  float bend = uv.y * uv.y;
  p.x += (sin(w) * 0.7 + sin(w * 2.3 + phase) * 0.3) * sway * bend * windStrength * gust * 1.3;
  p.z += cos(w * 0.73 + phase) * sway * 0.55 * bend * windStrength * gust;
  // soft clearing around the traveller: grass tufts and flowers lie down within about 1.7 m so the legs and boots read
  // (the tips drop toward the ground height at the feet; a blade's root stays put). Cosmetic only, no gameplay effect.
  if (kind < 1.5 && uv.y > 0.0) {
    float cd = distance(position.xz, playerPos.xz);
    float keep = mix(0.2, 1.0, smoothstep(0.45, 1.7, cd));
    p.y -= max(0.0, (p.y - playerPos.y) * (1.0 - keep)) * uv.y;
  }
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const WIND_FRAGMENT = /* glsl */ `
in vec3 vTint;
in vec2 vUv;
in vec3 vWorld;
in float vKind;
in float vPhase;
in float vGust;
out vec4 outColor;
#include <a3d_shadow>
${COMMON}
${PLAYER_FADE}

float seg(vec2 p, vec2 a, vec2 b, float r0, float r1) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(r0, r1, h);
}

void main() {
  if (nearFade(vWorld, 2.5, 7.0)) discard;
  if (vWorld.z > playerPos.z - 0.4 && distance(vWorld.xz, playerPos.xz) < 3.6 && playerFade(vWorld)) discard;
  int k = int(vKind + 0.5);
  vec2 uv = vUv;
  float cover = 0.0;
  float tone = 0.0;
  vec3 col = vTint;
  float ph = vPhase;
  if (k == 0) {
    // grass tuft: nine slender gracefully arching highland blades with mossy root AO and sunlit oat-gold tips
    float ribHi = 0.0;
    for (int i = 0; i < 9; i++) {
      float fi = float(i);
      float cx = 0.06 + fi * 0.11 + (hash21(vec2(ph, fi)) - 0.5) * 0.08;
      float h = 0.54 + 0.46 * hash21(vec2(fi, ph * 1.7));
      float lean = (hash21(vec2(ph + 3.0, fi)) - 0.5) * 0.46;
      float u = clamp(uv.y / h, 0.0, 1.0);
      float x = uv.x - cx - lean * u * u;
      float wdt = 0.046 * pow(max(1.0 - u, 0.0), 0.76) + 0.004;
      float inside = step(uv.y, h) * (1.0 - smoothstep(wdt * 0.46, wdt, abs(x)));
      if (inside > cover) {
        cover = inside;
        tone = u;
        ribHi = exp(-abs(x) / max(wdt * 0.35, 0.004)) * 0.18 * u;
      }
    }
    vec3 rootTint = vTint * vec3(0.42, 0.54, 0.38);
    vec3 tipTint = mix(vTint * vec3(1.18, 1.24, 0.84), vec3(0.68, 0.64, 0.24), smoothstep(0.62, 1.0, tone) * (0.28 + 0.32 * fract(ph * 3.7)));
    col = mix(rootTint, tipTint, smoothstep(0.0, 0.92, tone)) + vec3(0.06, 0.07, 0.02) * ribHi;
  } else if (k == 1) {
    // flower: slender arching stem, paired botanical leaves and luminous five-petal head
    float stem = 1.0 - smoothstep(0.011, 0.022, abs(uv.x - 0.5 - 0.045 * sin(uv.y * 3.1 + ph)));
    stem *= step(uv.y, 0.68);
    vec2 hc = vec2(0.5, 0.76);
    vec2 d = uv - hc;
    float r = length(d);
    float ang = atan(d.y, d.x);
    float petals = 0.185 * (0.74 + 0.26 * cos(5.0 * ang + ph));
    float head = 1.0 - smoothstep(petals * 0.78, petals, r);
    float core = 1.0 - smoothstep(0.038, 0.056, r);
    float leaf = (1.0 - smoothstep(0.0, 0.038, seg(uv, vec2(0.5, 0.12), vec2(0.75, 0.30), 0.034, 0.0))) +
                 (1.0 - smoothstep(0.0, 0.038, seg(uv, vec2(0.5, 0.20), vec2(0.24, 0.36), 0.034, 0.0)));
    vec3 green = vec3(0.09, 0.25, 0.07) * (0.75 + 0.55 * uv.y);
    float petalShade = 0.76 + 0.42 * smoothstep(0.03, 0.18, r) + 0.10 * cos(5.0 * ang + ph);
    vec3 petal = vTint * petalShade;
    col = mix(green, petal, head);
    col = mix(col, vec3(0.98, 0.68, 0.12), core);
    cover = max(max(stem, clamp(leaf, 0.0, 1.0)), head);
  } else if (k == 2) {
    // highland bracken fern: three arching pinnate fronds with deeply cut leaflets and woody rachis
    vec2 fRoot = uv - vec2(0.5, 0.03);
    float bestF = 0.0;
    float rachis = 0.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float ang = (fi - 1.0) * 0.56 + (hash21(vec2(ph, fi)) - 0.5) * 0.24;
      vec2 dir = vec2(sin(ang), cos(ang));
      float along = dot(fRoot, dir);
      float arch = (fi - 1.0 + 0.35 * sign(sin(ph + fi))) * 0.20 * along * along;
      float across = abs(dot(fRoot, vec2(dir.y, -dir.x)) - arch);
      float len = 0.68 + 0.26 * (1.0 - abs(fi - 1.0) * 0.45) * hash21(vec2(fi + 3.0, ph));
      float u = clamp(along / len, 0.0, 1.0);
      float env = sin(u * 3.14159) * 0.20 * (1.0 - 0.42 * u);
      float pinna = pow(0.5 + 0.5 * sin(along * 62.0 + across * 24.0 + fi * 1.4), 1.4);
      float wdt = env * (0.14 + 0.86 * pinna) * step(0.05, u) * step(along, len);
      float frond = 1.0 - smoothstep(wdt * 0.52, wdt + 0.008, across);
      float midrib = (1.0 - smoothstep(0.006, 0.014, across)) * step(0.0, along) * step(along, len * 0.96);
      float m = max(frond, midrib);
      if (m > bestF) {
        bestF = m;
        tone = u;
        rachis = midrib;
      }
    }
    cover = bestF;
    float fTex = vnoise(uv * 24.0 + ph) * 0.6 + vnoise(uv * 9.0 + ph * 1.7) * 0.4;
    vec3 rootC = vTint * vec3(0.40, 0.54, 0.36);
    vec3 tipC = mix(vTint * vec3(1.12, 1.18, 0.82), vec3(0.62, 0.58, 0.22), smoothstep(0.65, 1.0, tone) * 0.36);
    col = mix(rootC, tipC, smoothstep(0.0, 0.92, tone)) * (0.82 + 0.34 * fTex);
    col = mix(col, vec3(0.14, 0.22, 0.09), rachis * 0.55);
  } else if (k == 3) {
    // reed with a seed head on some plants
    float x = uv.x - 0.5 - 0.06 * sin(uv.y * 2.4 + ph);
    float blade = step(uv.y, 0.96) * (1.0 - smoothstep(0.018 * (1.0 - uv.y) + 0.004, 0.032 * (1.0 - uv.y) + 0.010, abs(x)));
    float seed = step(4.0, mod(ph, 6.0));
    vec2 d = vec2(x, (uv.y - 0.82) * 0.34);
    float head = seed * (1.0 - smoothstep(0.032, 0.048, length(d * vec2(1.6, 1.0)))) * step(0.7, uv.y) * step(uv.y, 0.94);
    cover = max(blade, head);
    col = mix(vTint * (0.48 + 0.82 * uv.y), vec3(0.28, 0.16, 0.07), head);
  } else if (k == 5) {
    // botanical wild-fern & clover herb spray (replaces flat triangular rosette paddles)
    vec2 d = uv - vec2(0.5, 0.02);
    float best = 0.0;
    float veinHi = 0.0;
    float speck = 0.0;
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float a = -1.12 + fi * 0.373 + (hash21(vec2(ph, fi)) - 0.5) * 0.18;
      vec2 dir = vec2(sin(a), cos(a));
      float along = dot(d, dir);
      float arch = (hash21(vec2(fi + 7.0, ph)) - 0.5) * 0.16 * along * along;
      float across = abs(dot(d, vec2(dir.y, -dir.x)) - arch);
      float len = 0.44 + 0.34 * hash21(vec2(fi, ph * 1.37));
      float u = clamp(along / len, 0.0, 1.0);
      float pinna = 0.5 + 0.5 * sin(along * 50.0 + fi * 1.9);
      float wdt = (0.042 * sin(u * 3.14159) + 0.026 * pinna * smoothstep(0.12, 0.86, u)) * step(0.0, along) * step(along, len);
      float inside = 1.0 - smoothstep(wdt * 0.5, wdt, across);
      if (inside > best) {
        best = inside;
        tone = u;
        veinHi = exp(-across * 42.0) * 0.22 * u;
        speck = smoothstep(0.68, 0.94, u) * smoothstep(0.62, 0.86, vnoise(uv * 28.0 + vec2(ph + fi * 2.3)));
      }
    }
    cover = best;
    float leafTex = vnoise(uv * 22.0 + ph) * 0.65 + vnoise(uv * 9.0 + ph * 1.7) * 0.35;
    col = vTint * (0.40 + 0.68 * tone + 0.24 * leafTex) + vec3(0.05, 0.07, 0.02) * veinHi;
    vec3 miniBloom = fract(ph * 2.9) < 0.5 ? vec3(0.96, 0.94, 0.82) : vec3(0.94, 0.82, 0.32);
    col = mix(col, miniBloom, speck * 0.72);
  } else if (k == 6) {
    // flower spike (lupine-like): a stem carrying many small florets, densest at the base of the head
    float x = uv.x - 0.5 - 0.05 * sin(uv.y * 2.5 + ph);
    float stem = 1.0 - smoothstep(0.012, 0.024, abs(x));
    stem *= step(uv.y, 0.55);
    float row = floor(uv.y * 22.0);
    float taper = 0.17 * (1.0 - smoothstep(0.52, 0.98, uv.y)) + 0.015;
    vec2 cell = vec2(floor((x + 0.25) * 16.0), row);
    float floret = hash21(cell + ph) > 0.28 ? 1.0 : 0.0;
    float within = step(abs(x), taper) * step(0.45, uv.y) * step(uv.y, 0.97) * floret;
    vec2 f = fract(vec2((x + 0.25) * 16.0, uv.y * 22.0)) - 0.5;
    within *= 1.0 - smoothstep(0.34, 0.46, length(f));
    cover = max(stem, within);
    vec3 green = vec3(0.1, 0.28, 0.07);
    col = mix(green, vTint * (0.8 + 0.5 * hash21(cell)), within);
  } else {
    // highland heather & golden gorse sprig cluster: eight organic multi-stemmed sprays with blossom panicles
    vec2 root = uv - vec2(0.5, 0.02);
    float sprig = 0.0;
    float bloomAmt = 0.0;
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float ang = -1.06 + fi * 0.303 + (hash21(vec2(ph, fi)) - 0.5) * 0.20;
      vec2 dir = vec2(sin(ang), cos(ang));
      float along = dot(root, dir);
      float curve = (hash21(vec2(fi + 4.0, ph)) - 0.5) * 0.20 * along * along;
      float across = abs(dot(root, vec2(dir.y, -dir.x)) - curve);
      float len = 0.52 + 0.38 * hash21(vec2(fi, ph * 1.3));
      float u = clamp(along / len, 0.0, 1.0);
      float needles = 0.5 + 0.5 * sin(along * 48.0 + fi * 2.1);
      float wdt = (0.040 * (1.0 - 0.62 * u) + 0.032 * needles * smoothstep(0.16, 0.86, u)) * step(0.0, along) * step(along, len);
      float sMask = 1.0 - smoothstep(wdt * 0.52, wdt, across);
      float panicle = smoothstep(0.42, 0.76, u) * (1.0 - smoothstep(0.92, 1.0, u)) * smoothstep(0.32, 0.68, vnoise(uv * 26.0 + vec2(ph + fi * 3.1)));
      if (sMask > sprig) {
        sprig = sMask;
        tone = u;
        bloomAmt = panicle;
      }
    }
    cover = sprig;
    float foliageVar = vnoise(uv * 21.0 + ph) * 0.6 + vnoise(uv * 8.0 + ph * 1.9) * 0.4;
    col = vTint * (0.36 + 0.62 * tone + 0.26 * foliageVar);
    float pick = fract(ph * 1.7);
    vec3 blossom = pick < 0.40 ? vec3(0.70, 0.44, 0.80) : pick < 0.70 ? vec3(0.95, 0.76, 0.22) : pick < 0.88 ? vec3(0.90, 0.56, 0.70) : vec3(0.97, 0.92, 0.74);
    col = mix(col, blossom * (0.84 + 0.32 * foliageVar), clamp(bloomAmt * 1.35, 0.0, 0.94));
  }
  if (cover < 0.5) discard;
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 n = normalize(vec3(0.0, 1.0, 0.0) + vec3((uv.x - 0.5) * 0.5, 0.0, 0.0));
  // a passing gust bends the blades over and shows their golden sunlit undersides: a luminous sheen travelling downwind
  col = mix(col, col * vec3(1.24, 1.20, 0.96) + vec3(0.035, 0.038, 0.012), vGust * uv.y * 0.9);
  float calm = k == 1 ? 0.0 : 1.0;
  ${TURF_CALM_GLSL("calm")}
  vec3 lit = lightSurface(col, n, mix(0.38 + 0.62 * uv.y, ${TURF_AO}, turfCalm * calm), 0.64, 0.72, view, vWorld);
#ifdef WIND_HERO_SHADOW
  lit *= 1.0 - heroContact(vWorld);
#endif
  outColor = vec4(applyFog(lit, vWorld, 1.0), 1.0);
}`;

/* ---------------------------------------------------------------- terrain */

export const PAINT_VERTEX = /* glsl */ `
attribute vec3 tint;
out vec3 vTint;
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vTint = tint;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const PAINT_FRAGMENT = /* glsl */ `
in vec3 vTint;
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
#include <a3d_shadow>
${COMMON}
void main() {
  vec2 p = vWorld.xz;
  float broad = fbm(p * 0.28);
  float brush = fbm(p * 1.6 + 3.1);
  float fine = vnoise(p * 7.5) * 0.6 + vnoise(p * 19.0) * 0.4;
  float stroke = vnoise(vec2(p.x * 11.0, p.y * 2.4 + broad * 5.0));
  vec3 albedo = vTint * (0.58 + 0.58 * broad) * (0.84 + 0.22 * brush + 0.16 * (stroke - 0.5) + 0.1 * (fine - 0.5));
  float grassy = smoothstep(0.0, 0.1, vTint.g - vTint.r * 0.92) * (1.0 - smoothstep(0.55, 0.9, vTint.r));
  // tiny wild flowers painted into the turf
  vec2 cell = floor(p * 2.1);
  vec2 local = fract(p * 2.1) - 0.5;
  float h = hash21(cell);
  float dot1 = step(0.9, h) * (1.0 - smoothstep(0.06, 0.1, length(local - (vec2(hash21(cell + 4.0), hash21(cell + 9.0)) - 0.5) * 0.6)));
  vec3 fc = h > 0.97 ? vec3(0.9, 0.82, 0.28) : h > 0.94 ? vec3(0.9, 0.9, 0.85) : vec3(0.62, 0.7, 0.95);
  albedo = mix(albedo, fc * 0.85, dot1 * grassy * 0.85);
  // WW47-M2 (GU47 only, paintAmt 0 on ?look=original): brush strokes laid along the wind, long downwind and narrow
  // across it, and an ochre band down the worn path with brush-broken edges. Mean factor ~1, so the key stays the key.
  vec2 wq = vec2(dot(p, WIND_DIR), dot(p, vec2(-WIND_DIR.y, WIND_DIR.x)));
  float lay = vnoise(vec2(wq.x * 0.9, wq.y * 7.0) + broad * 2.5);
  float bristle = vnoise(vec2(wq.x * 2.6, wq.y * 31.0));
  albedo *= mix(1.0, 0.82 + 0.3 * lay + 0.12 * (bristle - 0.5), paintAmt);
  float pathD = p.y - (3.5 + 1.7 * sin(0.082 * p.x));
  float pathBand = exp(-(pathD * pathD) / 0.55) * step(-52.0, p.x) * step(p.x, 58.0);
  float pathEdge = smoothstep(0.25, 0.75, pathBand + (lay - 0.5) * 0.5);
  albedo = mix(albedo, vec3(0.6, 0.4, 0.15) * (0.9 + 0.2 * bristle), pathEdge * 0.42 * paintAmt);
  // 6.0 uplift + highland slope strata: sculpted tussock & swell relief, rocky crag ledges on steep valley slopes,
  // warm sunlit grass ridges, cool mossy crevices, and damp shoreline darkening near SEA_LEVEL (-0.55)
  float e = 0.12;
  float h0 = vnoise(p * 2.4);
  float s0 = fbm(p * 0.6);
  vec2 tussock = vec2(vnoise(p * 2.4 + vec2(e, 0.0)) - h0, vnoise(p * 2.4 + vec2(0.0, e)) - h0) * 2.4;
  vec2 swell = vec2(fbm(p * 0.6 + vec2(e, 0.0)) - s0, fbm(p * 0.6 + vec2(0.0, e)) - s0) * 6.0;
  float slope = 1.0 - clamp(vNormal.y, 0.0, 1.0);
  float cragMask = smoothstep(0.14, 0.42, slope + smoothstep(3.2, 8.5, vWorld.y) * 0.24 + (broad - 0.5) * 0.18);
  float strata = 0.5 + 0.5 * sin(vWorld.y * 3.4 + brush * 4.2 + p.x * 0.18);
  vec3 cragRock = mix(vec3(0.24, 0.24, 0.22), vec3(0.46, 0.43, 0.36), strata) * (0.82 + 0.34 * fine);
  float mossCrev = smoothstep(0.46, 0.78, fbm(p * 0.85 + vec2(5.4, 2.1))) * (1.0 - smoothstep(0.55, 0.9, vNormal.y));
  albedo = mix(albedo, cragRock, cragMask * 0.78);
  albedo = mix(albedo, vec3(0.13, 0.24, 0.10) * (0.85 + 0.3 * fine), mossCrev * 0.45 * grassy);
  // Warm golden sunlit ridge grass & damp stone shoreline bank
  float ridgeWarm = smoothstep(1.2, 4.2, vWorld.y) * smoothstep(0.55, 0.92, vNormal.y) * grassy;
  albedo = mix(albedo, albedo * vec3(1.16, 1.08, 0.78), ridgeWarm * 0.42);
  float wetShore = 1.0 - smoothstep(-0.55, 0.08, vWorld.y);
  albedo *= mix(1.0, 0.68, wetShore * 0.65);
  vec2 relief = tussock + swell + vec2(strata - 0.5) * cragMask * 1.6;
  vec3 n = normalize(vNormal + vec3(relief.x, 0.0, relief.y));
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 lit = lightSurface(albedo, n, 0.84 + 0.16 * brush - mossCrev * 0.12, 0.32, 0.0, view, vWorld);
#ifdef WIND_HERO_SHADOW
  lit *= 1.0 - heroContact(vWorld);
#endif
  outColor = vec4(applyFog(lit, vWorld, 1.0), 1.0);
}`;

/* ---------------------------------------------------------------- sea */

export const SEA_FRAGMENT = /* glsl */ `
in vec3 vTint;
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
${COMMON}

float groundHSea(vec2 p) {
  float dx1 = p.x - 39.0, dz1 = p.y - 3.0;
  float dx2 = p.x + 27.0, dz2 = p.y - 1.0;
  return 0.3
    + 0.58 * sin(0.06 * p.x)
    + 0.32 * cos(0.17 * p.y + 0.04 * p.x)
    + 1.45 * exp(-(dx1 * dx1 / 240.0 + dz1 * dz1 / 160.0))
    + 1.15 * exp(-(dx2 * dx2 / 190.0 + dz2 * dz2 / 120.0));
}

float terrainShoreY(vec2 p) {
  float h = groundHSea(p);
  float s = smoothstep(8.0, 16.0, p.x);
  float ss = -13.2 - 1.2 * (1.0 - s);
  float sl = 2.6 + 9.0 * (1.0 - s);
  float drop = 1.0 - smoothstep(ss - sl, ss, p.y);
  h -= drop * (h + 2.15);
  float side = smoothstep(54.0, 84.0, abs(p.x - 2.0));
  float ridge = 7.5 * side * (0.7 + 0.3 * sin(0.23 * p.y + 0.4));
  return h + ridge * (1.0 - drop);
}

vec2 seaHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float seaVoronoiEdge(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = seaHash22(n + g);
      o = 0.5 + 0.36 * sin(t * 0.78 + 6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.24, sqrt(d2) - sqrt(d1));
}

float seaJacobianCaustic(vec2 p, float t, float depthM) {
  vec2 d0 = normalize(vec2(0.86, -0.51));
  vec2 d1 = normalize(vec2(-0.44, -0.90));
  vec2 d2 = normalize(vec2(0.68, 0.73));
  vec2 d3 = normalize(vec2(-0.91, 0.41));
  float k0 = 1.65; float k1 = 2.45; float k2 = 3.45; float k3 = 4.65;
  float c0 = -0.044 * k0 * k0 * sin(dot(d0, p) * k0 - t * 1.42 + 0.4);
  float c1 = -0.028 * k1 * k1 * sin(dot(d1, p) * k1 - t * 1.88 + 1.9);
  float c2 = -0.017 * k2 * k2 * sin(dot(d2, p) * k2 + t * 2.35 + 3.5);
  float c3 = -0.010 * k3 * k3 * sin(dot(d3, p) * k3 - t * 2.95 + 5.1);
  float hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  float hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  float hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;
  float focal = clamp(depthM * 0.42, 0.04, 0.54);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  float focus = clamp(1.0 / max(abs(jac), 0.20) - 0.88, 0.0, 2.5);
  return focus * smoothstep(0.06, 0.36, depthM) * exp(-depthM * 0.48);
}

float seaGgxD(float ndh, float alpha) {
  float a2 = alpha * alpha;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

vec3 seaSampleSky(vec3 dir, float t) {
  float up = clamp(dir.y, 0.0, 1.0);
  vec3 sky = mix(skyHorizon, skyMid, smoothstep(0.0, 0.28, up));
  sky = mix(sky, skyZenith, smoothstep(0.20, 0.82, up));
  float sunAmt = max(dot(dir, sunDir), 0.0);
  sky += sunCol * (pow(sunAmt, 8.0) * 0.24 + pow(sunAmt, 64.0) * 0.55);
  vec2 cp = dir.xz / max(dir.y + 0.11, 0.055) * 0.62 + vec2(t * 0.011, t * 0.004) + WIND_DIR * t * 0.006;
  float c = fbm(cp * 1.15);
  float cs = fbm((cp + sunDir.xz * 0.16) * 1.15);
  float cov = smoothstep(0.58 + 0.07 * clearSky, 0.74 + 0.05 * clearSky, c + 0.08 * fbm(cp * 4.0));
  cov *= smoothstep(0.01, 0.22, dir.y);
  float lit = clamp(0.52 + (c - cs) * 5.8, 0.0, 1.0);
  vec3 cloudShadowCol = mix(vec3(0.46, 0.56, 0.76), vec3(0.74, 0.82, 0.94), 0.5 * clearSky);
  vec3 cloud = mix(cloudShadowCol, vec3(1.28, 1.18, 1.02), lit) * cloudTint;
  return mix(sky, cloud, cov * 0.88);
}

void main() {
  vec2 p = vWorld.xz;
  float t = windTime;
  // Unconditional screen-footprint derivative LOD for alias-free alpine lake ripples.
  float foot = max(length(dFdx(p)), length(dFdy(p))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.10, 0.80, foot);
  float foamLod = 1.0 - smoothstep(0.18, 1.30, foot);

  // Exact signed depth below SEA_LEVEL (-0.55) matching terrain.ts, plus open-tarn basin deepening
  float bedY = terrainShoreY(p);
  float shoreDepth = max(0.0, -0.55 - bedY);
  float waterDepth = shoreDepth + smoothstep(-16.0, -68.0, p.y) * 4.8 * step(0.05, shoreDepth);

  // Breeze-patch modulated multi-octave capillary & gentle alpine swell ripples (aligned to WIND_DIR)
  float breezePatch = 0.52 + 0.48 * smoothstep(0.25, 0.85, fbm(p * 0.065 - WIND_DIR * t * 0.14)) * (0.7 + 0.3 * windGustBand(p * 0.6, t));
  float baseWindAng = atan(WIND_DIR.y, WIND_DIR.x);
  vec2 grad = vec2(0.0);
  float lostVar = 0.0;
  float crest = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float wl = 9.2 / pow(1.56, fi);
    float spread = sin(fi * 2.399963 + 0.7) * mix(0.68, 1.35, fi / 7.0);
    float ang = baseWindAng + spread;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * mix(0.38, 0.58, step(3.5, fi));
    float steep = mix(0.024, 0.015, fi / 7.0) * mix(0.75, 1.25, breezePatch);
    float vis = smoothstep(foot * 2.4, foot * 8.5, wl);
    float ph = k * dot(dir, p) - omega * t + fi * 1.93;
    float s = sin(ph);
    grad += dir * (steep * cos(ph) * exp(s * 0.25 - 0.10)) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
    crest += s * vis * 0.14;
  }

  // Epilogue boat Kelvin V-wake trailing behind boat.glb when boatWake.w > 0
  float wakeFoam = 0.0;
  if (boatWake.w > 0.001) {
    vec2 fwd = vec2(-sin(boatWake.z), -cos(boatWake.z));
    vec2 right = vec2(fwd.y, -fwd.x);
    vec2 rel = p - boatWake.xy;
    float behind = -dot(rel, fwd);
    float across = dot(rel, right);
    if (behind > -1.2 && behind < 34.0) {
      float bClamp = max(behind + 1.2, 0.0);
      float armSpread = 0.34 * bClamp + 0.55;
      float armDist = abs(abs(across) - armSpread);
      float env = exp(-bClamp * 0.085) * smoothstep(-1.2, 0.8, behind) * boatWake.w;
      float wakeWave = sin(armDist * 4.2 - t * 3.6 + bClamp * 0.55) * exp(-armDist * 1.15) * env;
      grad += right * (sign(across) * wakeWave * 0.09);
      wakeFoam = (exp(-armDist * 1.65) * (0.55 + 0.45 * sin(bClamp * 1.8 - t * 3.2)) + 0.45 * exp(-abs(across) * 1.8) * exp(-bClamp * 0.14)) * env;
    }
  }

  float calmNearShore = smoothstep(0.0, 0.75, shoreDepth);
  vec3 n = normalize(vec3(-grad.x * (0.36 + 0.64 * calmNearShore), 1.0, -grad.y * (0.36 + 0.64 * calmNearShore)));
  vec3 view = normalize(cameraPosition - vWorld);
  float depth = smoothstep(0.0, 5.2, waterDepth);

  // Physical Sierra alpine-tarn two-way Beer-Lambert optical absorption (n = 1.333):
  // warm amber-stone shore -> crystal jade-teal -> deep reflective sapphire-indigo basin
  vec3 sigmaA = vec3(0.46, 0.125, 0.068);
  float cosV = clamp(dot(n, view), 0.06, 1.0);
  float cosS = clamp(max(sunDir.y, 0.15), 0.15, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  float optDepth = min(waterDepth * 1.35, 14.0);
  vec3 T2 = exp(-sigmaA * (optDepth / cosTv + optDepth / cosTs));
  vec3 Tv = exp(-sigmaA * (optDepth / cosTv));

  vec3 shallow = vec3(0.030, 0.29, 0.33);
  vec3 deep = vec3(0.005, 0.068, 0.178);

  // Refracted warm alpine sand, gravel & mossy cobble bed + true Jacobian sun-glint caustics
  vec2 bedP = p - n.xz * (min(shoreDepth, 2.8) * 0.26) - sunDir.xz * (min(shoreDepth, 2.8) / max(cosS, 0.25)) * 0.28;
  float pebble = vnoise(bedP * 3.1) * 0.55 + vnoise(bedP * 8.2) * 0.45;
  vec3 bedSand = mix(vec3(0.56, 0.43, 0.24), vec3(0.20, 0.25, 0.18), smoothstep(0.35, 2.4, shoreDepth)) * (0.82 + 0.36 * pebble);
  float caustic = seaJacobianCaustic(bedP, t, shoreDepth) * causticLod;
  vec3 bedLight = skyCol * 0.32 + sunCol * (0.74 + caustic * 1.45) * max(sunGain, 0.18);
  vec3 bedLit = bedSand * bedLight;

  // Water-column volume scattering + sunlit jade wave-crest translucency
  vec3 scatterTone = mix(shallow, deep, pow(depth, 0.65));
  vec3 scatterLight = skyCol * 0.36 + sunCol * max(sunGain, 0.15) * 0.50 + vec3(0.04, 0.08, 0.14);
  float sss = pow(clamp(dot(-view, sunDir), 0.0, 1.0), 3.0) * smoothstep(-0.08, 0.42, crest) * max(sunGain, 0.1) * 0.44;
  vec3 col = bedLit * T2 + scatterTone * scatterLight * (vec3(1.0) - Tv) + vec3(0.06, 0.40, 0.38) * sunCol * sss;

  // Crisp Schlick Fresnel (F0 = 0.02) reflecting the true blue-gold sky dome & drifting cumulus clouds
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 refl = reflect(-view, n);
  vec3 skyc = seaSampleSky(normalize(vec3(refl.x, max(refl.y, 0.01), refl.z)), t);
  // GU47 phase 4 (ibl_reflections): softly rippled painterly reflection of far hillside, golden/emerald groves & mountains
#ifdef SHORE_REFLECTION
  if (refl.z < -0.01) {
    // Distant alpine mountain ridge silhouette reflection (ripple-softened)
    float tm = (-245.0 - vWorld.z) / refl.z;
    float mx = vWorld.x + refl.x * tm + n.x * 38.0;
    float my = vWorld.y + refl.y * tm + n.z * 18.0;
    float mPeak = -0.55 + 14.0 + 18.0 * fbm(vec2(mx * 0.011, 1.7)) + 4.5 * sin(mx * 0.022);
    float onMtn = (1.0 - smoothstep(mPeak - 2.4, mPeak + 2.4, my)) * smoothstep(-420.0, -140.0, -tm) * step(0.0, tm);
    vec3 mtnCol = mix(fogCol * 0.58, mix(skyMid * 0.38, sunCol * 0.34, 0.24), smoothstep(4.0, 26.0, my));
    skyc = mix(skyc, mtnCol, onMtn * 0.48);

    // Nearer far-shore sunlit hillside, autumn-gold & emerald forest reflection (organic fbm crown silhouette, no vertical bars)
    float th = (-104.0 - vWorld.z) / refl.z;
    float hx = vWorld.x + refl.x * th + n.x * 26.0;
    float hy = vWorld.y + refl.y * th + n.z * 14.0;
    float canopyShape = fbm(vec2(hx * 0.048, 1.7)) * 0.68 + vnoise(vec2(hx * 0.16, 4.3)) * 0.32;
    float kindN = fbm(vec2(hx * 0.075, 7.3));
    float pineK = smoothstep(0.54, 0.68, kindN);
    float aspenK = smoothstep(0.32, 0.46, kindN) * (1.0 - pineK);
    float treeTop = -0.55 + 2.8 + 6.4 * canopyShape;
    float onShore = (1.0 - smoothstep(treeTop - 1.6, treeTop + 1.4, hy)) * smoothstep(-185.0, -55.0, -th) * step(0.0, th);
    float bank = 1.0 - smoothstep(-0.55 + 0.6, -0.55 + 2.4, hy);
    vec3 oakAlb = vec3(0.11, 0.30, 0.11);
    vec3 pineAlb = vec3(0.055, 0.175, 0.095);
    vec3 aspenAlb = vec3(0.76, 0.50, 0.12);
    vec3 crownAlb = mix(mix(oakAlb, aspenAlb, aspenK), pineAlb, pineK) * (0.76 + 0.46 * canopyShape);
    vec3 rockBank = vec3(0.24, 0.23, 0.20);
    vec3 shoreAlb = mix(crownAlb, mix(vec3(0.17, 0.30, 0.12), rockBank, smoothstep(0.45, 0.78, vnoise(vec2(hx * 0.14, 4.1)))), bank);
    vec3 shoreLit = shoreAlb * (skyCol * 0.52 + sunCol * sunGain * 0.54);
    // Ripple-shimmered reflection fades softly with distance so water reads as liquid glass
    float rippleBreak = 0.70 + 0.30 * smoothstep(-0.08, 0.10, n.z);
    skyc = mix(skyc, mix(shoreLit, deep * 0.85, 0.22), onShore * 0.74 * rippleBreak);
  }
#endif
  float reflMix = clamp(fres * 0.86, 0.05, 0.82) * mix(0.68, 1.0, calmNearShore);
  col = mix(col, skyc, reflMix);

  // Variance-preserving GGX golden sun specular glints + warm shimmering sun-path
  vec3 H = normalize(sunDir + view);
  float alphaEff = clamp(sqrt(0.0012 + lostVar * 1.8), 0.028, 0.42);
  float ggxSpec = min(seaGgxD(max(dot(n, H), 0.0), alphaEff) * fres * 0.92 * max(sunDir.y + 0.12, 0.0), 5.8);
  float broadPath = pow(max(dot(refl, sunDir), 0.0), 34.0) * 0.38;
  col += sunCol * (ggxSpec + broadPath) * calmNearShore * max(sunGain, 0.12);

  // Soft organic Voronoi bubble-lace shoreline foam hugging the mossy bank & beach contour
  float cap0 = fbm(p * 1.15 + vec2(t * 0.11, -t * 0.08));
  float lap = 0.5 + 0.5 * sin(t * 1.3 - shoreDepth * 7.2 + cap0 * 4.2);
  float voroLace = mix(0.50, seaVoronoiEdge(p * 1.65 + vec2(t * 0.15, -t * 0.10), t), foamLod);
  float shoreFoam = (1.0 - smoothstep(0.01, 0.46, shoreDepth)) * (0.38 + 0.62 * lap) * (0.36 + 0.64 * voroLace);
  shoreFoam += (1.0 - smoothstep(0.0, 0.13, abs(shoreDepth - (0.24 + 0.20 * lap)))) * 0.46 * voroLace;
  float foam = clamp(shoreFoam * 0.82 + wakeFoam * 0.82, 0.0, 0.86);
  vec3 foamTint = mix(vec3(0.95, 0.97, 0.95), mix(skyHorizon, sunCol, 0.35), 0.28);
  col = mix(col, foamTint, foam);
  float alpha = smoothstep(0.0, 0.18, shoreDepth) * mix(0.72, 0.98, smoothstep(0.0, 1.8, shoreDepth));
  outColor = vec4(applyFog(col, vWorld, 1.0), alpha);
}`;

export const STREAM_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
${COMMON}

vec2 stHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float stVoronoiEdge(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = stHash22(n + g);
      o = 0.5 + 0.35 * sin(t * 0.95 + 6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.24, sqrt(d2) - sqrt(d1));
}

float stJacobianCaustic(vec2 p, float t, float depthM) {
  vec2 d0 = normalize(vec2(0.30, 0.95));
  vec2 d1 = normalize(vec2(-0.65, 0.76));
  vec2 d2 = normalize(vec2(0.82, 0.57));
  float k0 = 3.2; float k1 = 4.6; float k2 = 6.2;
  float c0 = -0.028 * k0 * k0 * sin(dot(d0, p) * k0 - t * 2.4 + 0.5);
  float c1 = -0.018 * k1 * k1 * sin(dot(d1, p) * k1 - t * 3.1 + 1.8);
  float c2 = -0.011 * k2 * k2 * sin(dot(d2, p) * k2 - t * 3.9 + 3.4);
  float hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x;
  float hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y;
  float hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y;
  float focal = clamp(depthM * 0.52, 0.04, 0.48);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  return clamp(1.0 / max(abs(jac), 0.22) - 0.90, 0.0, 2.2) * smoothstep(0.04, 0.22, depthM) * exp(-depthM * 0.65);
}

void main() {
  vec2 wp = vWorld.xz;
  // Unconditional screen-footprint derivative LOD for crisp stream riffles.
  float foot = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.06, 0.45, foot);
  float foamLod = 1.0 - smoothstep(0.10, 0.72, foot);

  float across = abs(vUv.x - 0.5) * 2.0;
  float t = windTime;
  float streamDepth = max(0.04, mix(0.92, 0.05, across * across));

  // Directional flowing spectral riffles along the carved mountain stream
  vec2 sp = vec2(vUv.x * 4.5, vUv.y * 1.4 - t * 0.95);
  vec2 grad = vec2(0.0);
  float lostVar = 0.0;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float wl = 2.4 / pow(1.55, fi);
    float ang = 1.5707963 + sin(fi * 2.399963) * 0.78;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float vis = smoothstep(foot * 2.2, foot * 7.5, wl);
    float ph = k * dot(dir, sp) - t * (1.9 + fi * 0.65) + fi * 1.4;
    float steep = mix(0.055, 0.032, fi / 4.0);
    grad += dir * (steep * cos(ph)) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
  }

  vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 view = normalize(cameraPosition - vWorld);

  // Sierra measured two-way Beer-Lambert crystal brook optics (n = 1.333)
  vec3 sigmaA = vec3(0.42, 0.11, 0.062);
  float cosV = clamp(dot(n, view), 0.06, 1.0);
  float cosS = clamp(max(sunDir.y, 0.16), 0.16, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  vec3 T2 = exp(-sigmaA * (streamDepth / cosTv + streamDepth / cosTs));
  vec3 Tv = exp(-sigmaA * (streamDepth / cosTv));

  float pebble = vnoise(wp * 4.5) * 0.6 + vnoise(wp * 11.0) * 0.4;
  vec3 bedCol = mix(vec3(0.48, 0.38, 0.22), vec3(0.24, 0.34, 0.22), pebble);
  float caustic = stJacobianCaustic(wp - n.xz * (streamDepth * 0.22), t, streamDepth) * causticLod;
  vec3 bedLit = bedCol * (skyCol * 0.36 + sunCol * (0.76 + caustic * 1.35) * max(sunGain, 0.18));

  vec3 deepC = vec3(0.025, 0.24, 0.34);
  vec3 shallowC = vec3(0.08, 0.44, 0.42);
  vec3 scatter = mix(shallowC, deepC, smoothstep(0.15, 0.85, streamDepth));
  vec3 col = bedLit * T2 + scatter * (skyCol * 0.4 + sunCol * max(sunGain, 0.15) * 0.55) * (vec3(1.0) - Tv);

  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 refl = reflect(-view, n);
  float rup = clamp(refl.y, 0.0, 1.0);
  vec3 skyRefl = mix(mix(skyHorizon, skyMid, smoothstep(0.0, 0.35, rup)), skyZenith, smoothstep(0.25, 0.85, rup));
  col = mix(col, skyRefl, clamp(fres * 0.78, 0.04, 0.72));

  vec3 H = normalize(sunDir + view);
  float alphaEff = clamp(sqrt(0.0028 + lostVar * 2.2), 0.05, 0.45);
  float a2 = alphaEff * alphaEff;
  float ndh = max(dot(n, H), 0.0);
  float dGgx = ndh * ndh * (a2 - 1.0) + 1.0;
  float spec = min((a2 / max(3.14159265 * dGgx * dGgx, 1e-4)) * fres * 0.48 * max(sunDir.y, 0.0), 3.2);
  col += sunCol * spec * max(sunGain, 0.15);

  // Voronoi bubble-edge bank foam hugging both stream edges
  float voro = mix(0.52, stVoronoiEdge(vec2(vUv.x * 6.0, vUv.y * 2.2 - t * 0.85), t), foamLod);
  float foam = smoothstep(0.70, 0.97, across) * (0.40 + 0.60 * voro);
  col = mix(col, vec3(0.92, 0.96, 0.92), foam * 0.78);
${WHITE_WATER_GLSL}
  float alpha = (1.0 - smoothstep(0.88, 1.0, across)) * 0.94;
  outColor = vec4(applyFog(col, vWorld, 1.0), alpha);
}`;

/* ---------------------------------------------------------------- sky */

export const SKY_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
${COMMON}
#include <a3d_sky>
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float up = clamp(dir.y, 0.0, 1.0);
  // WW47-S1: the gradient comes from the daylight key (the 4.6 colours under ?look=original)
  vec3 horizon = skyHorizon;
  vec3 mid = skyMid;
  vec3 zenith = skyZenith;
  vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.3, up));
  sky = mix(sky, zenith, smoothstep(0.22, 0.85, up));
  float sunAmt = max(dot(dir, sunDir), 0.0);
  vec3 sunLegacy = sunCol * (pow(sunAmt, 6.0) * 0.16 + pow(sunAmt, 90.0) * 0.7 + pow(sunAmt, 2000.0) * 8.0);
  // painted sun: a soft disc (0.6 deg radius) inside a wide warm glow, plus warm haze along the horizon
  vec3 sunPainted = sunCol * (a3dSunGlow(dir, sunDir, 9.0) * 0.22 + a3dSunGlow(dir, sunDir, 160.0) * 0.6 + a3dSunDisc(dir, sunDir, 0.0105) * 6.0)
    + a3dHorizonHaze(dir, mix(horizon, sunCol, 0.35) * 0.18, 0.16);
  sky += mix(sunLegacy, sunPainted, skyPainted);
  vec2 cp = dir.xz / max(dir.y + 0.09, 0.035) * 0.62 + vec2(windTime * 0.011, windTime * 0.004);
  // the painted clouds drift with the prevailing wind (wind.ts) instead of the fixed 4.6 drift
  cp += skyPainted * WIND_DIR * windTime * 0.006;
  float c = fbm(cp * 1.15);
  float cs = fbm((cp + sunDir.xz * 0.16) * 1.15);
  // High-altitude wispy cirrus brushed along the wind
  float cirrus = smoothstep(0.56, 0.82, fbm(vec2(dot(cp, WIND_DIR) * 0.75, dot(cp, vec2(-WIND_DIR.y, WIND_DIR.x)) * 2.9) + 4.2)) * smoothstep(0.08, 0.42, dir.y) * clearSky * 0.28;
  sky = mix(sky, mix(horizon, cloudTint * 1.08, 0.68), cirrus);
  // Sculpted painterly cumulus deck: golden-cream sunlit tops and cool silver-lilac shaded bellies
  float cov = smoothstep(0.58 + 0.07 * clearSky, 0.74 + 0.05 * clearSky, c + 0.09 * fbm(cp * 4.2));
  cov *= smoothstep(0.0, 0.2, dir.y);
  float lit = clamp(0.50 + (c - cs) * 6.0, 0.0, 1.0);
  vec3 cloud = mix(mix(vec3(0.46, 0.54, 0.74), vec3(0.74, 0.81, 0.94), 0.52 * clearSky), vec3(1.28, 1.18, 1.02), lit) * cloudTint;
  cloud = mix(cloud, horizon * 1.04, smoothstep(0.1, 0.0, dir.y) * 0.78);
  // stars after the bell: the a3d_sky hash field, faded under clouds and toward the horizon
  sky += vec3(0.9, 0.92, 1.0) * a3dStars(dir, 0.012 * starAmt) * starAmt * 1.6 * (1.0 - cov);
  sky = mix(sky, cloud, cov * 0.92);
  sky = mix(horizon, sky, smoothstep(-0.12, 0.0, dir.y));
  outColor = vec4(sky, 1.0);
}`;

/* ---------------------------------------------------------------- props */

export const PROP_VERTEX = /* glsl */ `
attribute vec3 tint;
attribute float sway;
attribute float phase;
attribute float kind;
out vec3 vTint;
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out float vKind;
void main() {
  vTint = tint;
  vUv = uv;
  vKind = kind;
  vec3 p = position;
  float gust = 0.55 + 0.45 * sin(windTime * 0.31 + position.x * 0.045 + position.z * 0.03);
  float w = windTime * 1.35 + phase;
  p.x += (sin(w + position.y * 0.5) * 0.7 + sin(w * 2.1 + phase * 1.7) * 0.3) * sway * gust;
  p.z += cos(w * 0.8 + position.x * 0.2) * sway * 0.5 * gust;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const PROP_FRAGMENT = /* glsl */ `
in vec3 vTint;
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in float vKind;
out vec4 outColor;
#include <a3d_shadow>
${COMMON}
${PLAYER_FADE}

void main() {
  if (nearFade(vWorld, 4.5, 11.0)) discard;
  int k = int(vKind + 0.5);
  if (k <= 1 && vWorld.z > playerPos.z - 0.4 && distance(vWorld.xz, playerPos.xz) < 3.6 && playerFade(vWorld)) discard;
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 n = normalize(vNormal);
  if (dot(n, view) < 0.0) n = -n;
  vec2 uv = vUv;
  vec3 wp = vWorld;
  vec3 albedo = vTint;
  float wrap = 0.25, sss = 0.0, ao = 1.0, spec = 0.0, emissive = 0.0;
  if (k == 0) {
    // leaf mass: clumps of lighter and darker leaves, painterly gouache normal brushwork, sunlit tops, translucent edges
    float clump = vnoise(wp.xz * 0.8 + wp.y * 1.3);
    float leaf = vnoise(wp.xy * 5.5 + wp.zz * 2.2) * 0.55 + vnoise(wp.zy * 8.0 + wp.xx * 3.0) * 0.45;
    float brushX = vnoise(wp.xy * 3.8 + vec2(1.7, 4.3)) - 0.5;
    float brushZ = vnoise(wp.zy * 3.8 + vec2(6.1, 2.9)) - 0.5;
    n = normalize(n + vec3(brushX, (leaf - 0.5) * 0.55, brushZ) * 0.36);
    float dap = smoothstep(0.62, 0.86, vnoise(wp.xz * 2.6 + wp.y * 2.2));
    albedo = vTint * (0.62 + 0.62 * leaf) * (0.82 + 0.34 * clump) + vTint * vec3(0.55, 0.5, 0.1) * dap * 0.55;
    wrap = 0.65; sss = 0.82;
    ao = 0.52 + 0.48 * clamp(n.y * 0.5 + 0.55, 0.0, 1.0);
  } else if (k == 1) {
    float streak = vnoise(vec2(uv.x * 7.0, uv.y * 0.9));
    float ring = vnoise(vec2(uv.x * 22.0, uv.y * 3.0));
    albedo = vTint * (0.62 + 0.55 * streak) * (0.88 + 0.2 * ring);
    wrap = 0.3;
  } else if (k == 2) {
    float row = floor(uv.y / 0.24);
    float f = fract(uv.y / 0.24);
    float tone = 0.8 + 0.35 * hash21(vec2(row, 3.0));
    float grain = vnoise(vec2(uv.x * 1.3 + row * 4.0, uv.y * 24.0));
    float seam = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.94, 1.0, f));
    albedo = vTint * tone * (0.82 + 0.3 * grain) * mix(0.55, 1.0, seam);
  } else if (k == 3) {
    float stain = vnoise(uv * 2.2 + 3.0) * 0.5 + vnoise(uv * 9.0) * 0.5;
    float trowel = vnoise(vec2(uv.x * 5.2, uv.y * 1.4));
    albedo = vTint * (0.84 + 0.22 * stain + 0.08 * (trowel - 0.5));
    wrap = 0.32;
  } else if (k == 4) {
    float row = uv.y / 0.5;
    float r = floor(row);
    float col = uv.x / 0.62 + 0.5 * mod(r, 2.0);
    vec2 cellId = vec2(floor(col), r);
    float tone = 0.78 + 0.4 * hash21(cellId);
    float f = fract(row);
    float edge = smoothstep(0.0, 0.2, f) ;
    float side = smoothstep(0.0, 0.05, fract(col)) * (1.0 - smoothstep(0.95, 1.0, fract(col)));
    float moss = smoothstep(0.56, 0.84, vnoise(uv * 1.8 + 5.0));
    albedo = mix(vTint * tone, vec3(0.24, 0.37, 0.14), moss * 0.42) * mix(0.55, 1.0, edge) * mix(0.8, 1.0, side);
    wrap = 0.2;
  } else if (k == 5) {
    // Organic fractured highland stone, granite ledges & weathered masonry (zero regular horizontal stripes)
    float fracA = fbm(wp.xz * 0.36 + vec2(wp.y * 0.42, wp.x * 0.11));
    float fracB = vnoise(wp.xz * 1.9 + wp.y * 1.3) * 0.55 + vnoise(wp.xz * 6.5 + wp.y * 4.5) * 0.45;
    float crack = smoothstep(0.24, 0.66, fracA * 0.55 + fracB * 0.45);
    float mossPatch = smoothstep(0.42, 0.76, fbm(wp.xz * 0.55 + vec2(3.7, 8.1))) * clamp(n.y * 1.05 + 0.15, 0.0, 1.0);
    float lichen = smoothstep(0.70, 0.90, vnoise(wp.xy * 3.8 + wp.zz * 2.9));
    n = normalize(n + vec3((fracA - 0.5) * 0.45, (fracB - 0.5) * 0.28, (vnoise(wp.zy * 2.4) - 0.5) * 0.45));
    albedo = vTint * (0.56 + 0.56 * crack) * (0.86 + 0.28 * fracB);
    albedo = mix(albedo, vec3(0.16, 0.30, 0.11), mossPatch * 0.58);
    albedo = mix(albedo, vec3(0.52, 0.54, 0.32), lichen * 0.22);
    ao = 0.68 + 0.32 * crack;
    wrap = 0.16;
  } else if (k == 6) {
    float plank = floor(wp.z * 1.85);
    float f = fract(wp.z * 1.85);
    float tone = 0.78 + 0.38 * hash21(vec2(plank, 7.0));
    float grain = vnoise(vec2(wp.x * 6.0 + plank * 5.0, wp.z * 3.0));
    albedo = vTint * tone * (0.8 + 0.3 * grain) * mix(0.45, 1.0, smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.92, 1.0, f)));
  } else if (k == 7) {
    vec3 refl = reflect(-view, n);
    albedo = mix(vec3(0.04, 0.09, 0.12), vec3(0.3, 0.45, 0.55), clamp(refl.y * 0.5 + 0.4, 0.0, 1.0));
    emissive = 0.22 * (0.7 + 0.3 * sin(wp.x * 3.0));
    spec = 0.5;
  } else if (k == 8) {
    float brushRing = 0.88 + 0.12 * sin(wp.y * 68.0 + vnoise(wp.xz * 14.0) * 3.0);
    float patina = smoothstep(0.58, 0.86, vnoise(wp.xz * 5.5 + wp.y * 3.2)) * (1.0 - clamp(abs(n.y), 0.0, 0.65));
    albedo = mix(vTint * brushRing, vec3(0.24, 0.48, 0.41), patina * 0.38);
    spec = mix(1.15, 0.35, patina);
    wrap = 0.12;
  } else if (k == 9) {
    float weave = 0.9 + 0.1 * sin(uv.x * 90.0) * sin(uv.y * 90.0);
    float fold = vnoise(uv * 3.0);
    albedo = vTint * weave * (0.88 + 0.18 * fold);
    wrap = 0.7; sss = 0.8;
  } else if (k == 10) {
    albedo = vTint;
    wrap = 0.5; sss = 0.3;
  } else {
    // k == 11 (KIND.paint): sculpted highland distant hills, coastal headlands & stratified mountain ranges
    float broadH = fbm(wp.xz * 0.048 + vec2(1.4, 3.7));
    float ridge = fbm(wp.xz * 0.14 + vec2(7.2, 2.3));
    float fineH = vnoise(wp.xz * 0.65 + wp.y * 0.45);
    float eps = 1.6;
    float gx = fbm((wp.xz + vec2(eps, 0.0)) * 0.09) - fbm((wp.xz - vec2(eps, 0.0)) * 0.09);
    float gz = fbm((wp.xz + vec2(0.0, eps)) * 0.09) - fbm((wp.xz - vec2(0.0, eps)) * 0.09);
    float strataWave = sin(wp.y * 1.15 + ridge * 4.8 + wp.x * 0.055);
    n = normalize(n + vec3(gx * 2.8, strataWave * 0.16, gz * 2.8));
    float slope = 1.0 - clamp(n.y, 0.0, 1.0);
    float isFarMtn = smoothstep(-180.0, -255.0, wp.z);
    // Layered highland rock strata on steep faces & coastal crags
    float rockMask = smoothstep(0.11, 0.40, slope + smoothstep(3.5, 14.0, wp.y) * 0.34 + (ridge - 0.5) * 0.30);
    vec3 cliffCol = mix(vec3(0.20, 0.21, 0.22), vec3(0.42, 0.40, 0.34), 0.5 + 0.5 * strataWave) * (0.80 + 0.38 * fineH);
    vec3 mtnRock = mix(vec3(0.18, 0.26, 0.36), vec3(0.46, 0.55, 0.64), smoothstep(8.0, 22.0, wp.y) * (0.5 + 0.5 * strataWave));
    // Sunlit golden grass ridges, deep mossy gullies & highland purple heather drifts on the far shore hills
    vec3 sunlitTurf = mix(vTint * (0.52 + 0.68 * broadH), vec3(0.48, 0.50, 0.16), smoothstep(0.48, 0.82, ridge) * (1.0 - isFarMtn) * 0.56);
    float heatherPatch = smoothstep(0.52, 0.78, fbm(wp.xz * 0.085 + vec2(11.3, 4.9))) * (1.0 - isFarMtn);
    sunlitTurf = mix(sunlitTurf, vec3(0.34, 0.22, 0.42), heatherPatch * 0.44);
    vec3 mossyHollow = vec3(0.09, 0.20, 0.10);
    sunlitTurf = mix(mossyHollow, sunlitTurf, smoothstep(0.16, 0.64, broadH));
    albedo = mix(sunlitTurf, mix(cliffCol, mtnRock, isFarMtn), rockMask * 0.84);
    ao = 0.66 + 0.34 * smoothstep(0.22, 0.78, ridge);
    wrap = 0.20;
  }
  // WW47-M2 (GU47 only): triplanar brush grain on the painted props (not the glass, k 7, or the brass, k 8), strokes
  // stretched along one axis of each plane so plaster, wood and stone read as gouache rather than flat fills
  if (paintAmt > 0.0 && k != 7 && k != 8) {
    vec3 bw = pow(abs(n), vec3(4.0));
    bw /= bw.x + bw.y + bw.z + 1e-4;
    float gx = vnoise(vec2(wp.z * 9.0, wp.y * 2.2));
    float gy = vnoise(vec2(dot(wp.xz, WIND_DIR) * 2.2, dot(wp.xz, vec2(-WIND_DIR.y, WIND_DIR.x)) * 9.0));
    float gz = vnoise(vec2(wp.x * 9.0, wp.y * 2.2));
    float grain = gx * bw.x + gy * bw.y + gz * bw.z;
    albedo *= mix(1.0, 0.88 + 0.24 * grain, paintAmt);
  }
  vec3 lit = lightSurface(albedo, n, ao, wrap, sss, view, wp);
  if (spec > 0.0) {
    vec3 h = normalize(sunDir + view);
    lit += sunCol * pow(max(dot(n, h), 0.0), 36.0) * spec * 0.9;
  }
  lit += albedo * vec3(1.0, 0.75, 0.4) * emissive;
  // sky-coloured rim keeps silhouettes from going muddy against the haze; canopies catch a warm backlit rim
  float rim = pow(1.0 - max(dot(n, view), 0.0), 3.0);
  lit += skyCol * albedo * rim * 0.1;
  if (k == 0) {
    float warmRim = pow(1.0 - max(dot(n, view), 0.0), 2.2) * (0.32 + 0.68 * clamp(dot(n, sunDir) * 0.5 + 0.5, 0.0, 1.0));
    lit += sunCol * albedo * warmRim * 0.24;
  }
  outColor = vec4(applyFog(lit, wp, 1.0), 1.0);
}`;

export const TRAVELLER_VERTEX = /* glsl */ `
attribute vec3 tint;
attribute float kind;
attribute float limb;
out vec3 vTint;
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out float vKind;

vec3 rotX(vec3 p, vec3 pivot, float a) {
  vec3 q = p - pivot;
  float c = cos(a), s = sin(a);
  return pivot + vec3(q.x, q.y * c - q.z * s, q.y * s + q.z * c);
}
vec3 rotXn(vec3 n, float a) {
  float c = cos(a), s = sin(a);
  return vec3(n.x, n.y * c - n.z * s, n.y * s + n.z * c);
}

void main() {
  vTint = tint;
  vUv = uv;
  vKind = kind;
  vec3 p = position;
  vec3 n = normal;
  int l = int(limb + 0.5);
  float sw = sin(gait) * 0.8 * walkAmt;
  float a = 0.0;
  vec3 pivot = vec3(0.0);
  if (l == 1) { pivot = vec3(-0.12, 0.86, 0.0); a = sw * (1.0 - hopAmt) - hopAmt * 0.7; }
  else if (l == 2) { pivot = vec3(0.12, 0.86, 0.0); a = -sw * (1.0 - hopAmt) - hopAmt * 0.25; }
  else if (l == 3) { pivot = vec3(-0.3, 1.42, 0.0); a = -sw * 0.95 - hopAmt * 2.4; }
  else if (l == 4) { pivot = vec3(0.3, 1.42, 0.0); a = sw * 0.95 - hopAmt * 2.4; }
  if (l >= 1 && l <= 4) { p = rotX(p, pivot, a); n = rotXn(n, a); }
  if (l == 5) {
    float flap = (0.05 + 0.14 * walkAmt + 0.05 * hopAmt) * (1.55 - p.y) * (0.6 + 0.4 * sin(windTime * 4.0 + p.y * 3.0 + gait));
    p.z -= flap + 0.04 * walkAmt;
  }
  p.y += abs(sin(gait)) * 0.07 * walkAmt;
  p.z += (p.y - 0.9) * 0.07 * walkAmt;
  p.y *= 1.0 + squash;
  p.xz *= 1.0 - squash * 0.5;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * n);
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

/* ---------------------------------------------------------------- billboards and ribbons */

export const GLOW_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  vec3 center = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 toCam = normalize(cameraPosition - center);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 up = cross(toCam, right);
  vec3 w = center + right * position.x + up * position.y;
  vWorld = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

export const GLOW_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
${COMMON}
void main() {
  vec2 d = vUv - 0.5;
  float r = length(d) * 2.0;
  float ang = atan(d.y, d.x);
  float pulse = 0.78 + 0.22 * sin(windTime * 2.2 + glowSeed);
  float core = exp(-r * r * 5.0);
  float rays = pow(0.5 + 0.5 * cos(ang * 6.0 + windTime * 0.35 + glowSeed), 3.0) * exp(-r * 3.2) * 0.55;
  float a = (core + rays) * (1.0 - smoothstep(0.85, 1.0, r)) * glowAmount * pulse;
  outColor = vec4(glowColor * a, a);
}`;

export const MOTE_VERTEX = /* glsl */ `
attribute vec3 tint;
out vec2 vUv;
out float vSeed;
out vec3 vWorld;
${WIND_GLSL}
void main() {
  vUv = uv;
  vSeed = tint.x;
  float t = windTime * 0.36 + tint.x * 40.0;
  float drift = mod(windTime * (0.45 + 0.35 * tint.x) + tint.x * 36.0, 28.0) - 14.0;
  vec3 c = position + vec3(
    WIND_DIR.x * drift * 0.55 + sin(t * 1.25) * 1.4,
    sin(t * 0.85) * 0.95 + 0.35 * cos(t * 0.42 + tint.x * 11.0),
    WIND_DIR.y * drift * 0.55 + cos(t * 1.05) * 1.25
  );
  vec3 center = (modelMatrix * vec4(c, 1.0)).xyz;
  vec3 toCam = normalize(cameraPosition - center);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 up = cross(toCam, right);
  vec2 q = (uv - 0.5) * tint.y;
  vec3 w = center + right * q.x + up * q.y;
  vWorld = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

export const MOTE_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vSeed;
in vec3 vWorld;
out vec4 outColor;
${COMMON}
void main() {
  vec2 d = vUv - 0.5;
  float r = length(d) * 2.0;
  float tw = 0.52 + 0.48 * sin(windTime * (1.2 + vSeed * 2.2) + vSeed * 60.0);
  // Larger motes read as sunlit dandelion-seed wisps (feathery pappus halo + slender seed stem); smaller as golden pollen
  float isSeed = step(0.56, vSeed);
  vec2 puffD = vUv - vec2(0.5, 0.64);
  float ang = atan(puffD.y, puffD.x);
  float rays = 0.62 + 0.38 * pow(0.5 + 0.5 * cos(ang * 9.0 + vSeed * 12.0), 2.0);
  float puff = (1.0 - smoothstep(0.08, 0.34, length(puffD))) * rays;
  float stem = (1.0 - smoothstep(0.014, 0.032, abs(d.x))) * step(0.18, vUv.y) * step(vUv.y, 0.64);
  float achene = 1.0 - smoothstep(0.03, 0.07, length(vUv - vec2(0.5, 0.22)));
  float seedShape = clamp(puff * 0.95 + stem * 0.55 + achene * 0.85, 0.0, 1.0);
  float pollenShape = pow(1.0 - clamp(r, 0.0, 1.0), 2.2);
  float a = mix(pollenShape * 0.82, seedShape * 0.76, isSeed) * tw;
  float fade = (1.0 - clamp(distance(cameraPosition, vWorld) / 85.0, 0.0, 1.0)) * smoothstep(1.2, 3.2, distance(cameraPosition, vWorld));
  vec3 tintCol = mix(vec3(1.0, 0.92, 0.58), vec3(1.0, 0.97, 0.84), isSeed) * mix(vec3(1.0), sunCol * 1.12, 0.45);
  outColor = vec4(tintCol * a * fade, a * fade);
}`;

export const HAZE_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const HAZE_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
${COMMON}
void main() {
  vec2 p = vec2(vUv.x * 15.0 - windTime * 0.035 + hazePhase, vUv.y * 3.0 + hazePhase);
  float n = 0.65 * vnoise(p) + 0.35 * vnoise(p * 2.1 + windTime * 0.013);
  float edge = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
  float height = smoothstep(0.0, 0.16, vUv.y) * (1.0 - smoothstep(0.40, 1.0, vUv.y));
  float a = edge * height * (0.3 + n * 0.7) * hazeOpacity;
  vec3 col = mix(fogCol * 1.35, vec3(1.0, 0.96, 0.82), 0.35);
  outColor = vec4(col, a);
}`;

export const SHAFT_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
${COMMON}
void main() {
  float across = 1.0 - smoothstep(0.0, 1.0, abs(vUv.x - 0.5) * 2.0);
  across *= across;
  float along = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float flicker = 0.7 + 0.3 * vnoise(vec2(vUv.x * 6.0 + shaftSeed, windTime * 0.12 + shaftSeed));
  float a = across * along * flicker * shaftOpacity;
  outColor = vec4(sunCol * 1.0 + vec3(0.1), a);
}`;

export const BLOB_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const BLOB_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.15, 1.0, r)) * shadowOpacity;
  outColor = vec4(0.06, 0.1, 0.03, a);
}`;

/* ---------------------------------------------------------------- catenary kite thread */

export const THREAD_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
${WIND_GLSL}
void main() {
  vUv = uv;
  float s = uv.y;
  float arch = 4.0 * s * (1.0 - s);
  vec3 c = mix(threadAnchor, threadTip, s);
  c.y -= threadSag * arch;
  float bow = 0.22 * arch * (0.72 + 0.28 * sin(windTime * 2.1 + s * 3.14159));
  c.xz += WIND_DIR * bow;
  vec3 tang = normalize(threadTip - threadAnchor + vec3(0.0, -threadSag * 4.0 * (1.0 - 2.0 * s), 0.0) + vec3(WIND_DIR.x, 0.0, WIND_DIR.y) * (0.22 * 4.0 * (1.0 - 2.0 * s)));
  vec3 toCam = normalize(cameraPosition - c);
  vec3 side = cross(tang, toCam);
  float sideLen = length(side);
  side = sideLen > 1e-4 ? side / sideLen : vec3(1.0, 0.0, 0.0);
  vec3 w = c + side * ((uv.x - 0.5) * 0.017);
  vWorld = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

export const THREAD_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
${COMMON}
void main() {
  float across = abs(vUv.x - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.18, 1.0, across);
  float ends = smoothstep(0.0, 0.05, vUv.y) * (1.0 - smoothstep(0.95, 1.0, vUv.y));
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 linen = lightSurface(vec3(0.95, 0.90, 0.78), vec3(0.0, 1.0, 0.0), 1.0, 0.75, 0.55, view, vWorld);
  float distFade = 1.0 - smoothstep(18.0, 42.0, distance(cameraPosition, vWorld));
  float alpha = core * ends * distFade * 0.55;
  outColor = vec4(applyFog(linen, vWorld, 1.0), alpha);
}`;

/* ---------------------------------------------------------------- bell harmonic ripple flipbook */

export const RIPPLE_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float idx = floor(mod(max(0.0, windTime) * 16.0, 32.0));
  float colIdx = mod(idx, 8.0);
  float rowIdx = floor(idx / 8.0);
  vec2 cellUv = vec2((colIdx + clamp(vUv.x, 0.03, 0.97)) / 8.0, (rowIdx + clamp(vUv.y, 0.03, 0.97)) / 4.0);
  vec4 texel = texture(rippleMap, cellUv);
  outColor = vec4(texel.rgb * 1.15, texel.a * rippleAlpha);
}`;
