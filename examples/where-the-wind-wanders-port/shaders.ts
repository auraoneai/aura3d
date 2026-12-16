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
  vec3 hemi = mix(gndCol, skyCol, n.y * 0.5 + 0.5) * 0.92;
  float vis = sunVisibility(world, n);
  vec3 sun = sunCol * sunGain * lam * vis;
  float back = sss * pow(clamp(dot(-view, sunDir), 0.0, 1.0), 2.0) * 0.8 * vis;
  return albedo * (hemi * ao + sun * mix(1.0, ao, 0.7) + sunCol * back);
}

bool nearFade(vec3 world, float d0, float d1) {
  float t = smoothstep(d0, d1, distance(cameraPosition, world));
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return t < ign;
}

vec3 applyFog(vec3 c, vec3 world, float scale) {
  float d = distance(cameraPosition, world);
  float dScaled = d * scale;
  float dFog = max(0.0, dScaled - 96.0);
  float f = smoothstep(96.0, 360.0, dScaled) * (1.0 - exp(-pow(fogDensity * dFog * 1.25, 2.0)));
  c = mix(c, fogCol, clamp(f, 0.0, 0.78));
  // WW47-S3: low fog pooling over the far sea beyond 96 m at golden hour and dusk; 0 at midday
  return a3dFogHeight(c, mix(fogCol, sunCol, 0.18), max(0.0, d - 96.0), world.y, 0.0, 0.012 * fogHeight * scale, -0.55, 0.9, 0.45 * fogHeight);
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
    // grass tuft: seven gracefully curved highland blades with root-to-tip ambient occlusion
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float cx = 0.08 + fi * 0.14 + (hash21(vec2(ph, fi)) - 0.5) * 0.11;
      float h = 0.60 + 0.40 * hash21(vec2(fi, ph * 1.7));
      float lean = (hash21(vec2(ph + 3.0, fi)) - 0.5) * 0.38;
      float x = uv.x - cx - lean * uv.y * uv.y;
      float wdt = 0.088 * (1.0 - uv.y / h);
      float inside = step(uv.y, h) * (1.0 - smoothstep(wdt * 0.52, wdt, abs(x)));
      if (inside > cover) { cover = inside; tone = fi * 0.14 + uv.y / h * 0.64; }
    }
    col = vTint * (0.46 + 0.88 * tone * 0.8 + 0.30 * uv.y);
  } else if (k == 1) {
    // flower: stem, two leaves and a five-petal head
    float stem = 1.0 - smoothstep(0.016, 0.03, abs(uv.x - 0.5 - 0.04 * sin(uv.y * 3.0 + ph)));
    stem *= step(uv.y, 0.64);
    vec2 hc = vec2(0.5, 0.74);
    vec2 d = uv - hc;
    float ang = atan(d.y, d.x);
    float petals = 0.2 * (0.78 + 0.22 * cos(5.0 * ang + ph));
    float head = 1.0 - smoothstep(petals * 0.82, petals, length(d));
    float core = 1.0 - smoothstep(0.045, 0.06, length(d));
    float leaf = (1.0 - smoothstep(0.0, 0.05, seg(uv, vec2(0.5, 0.12), vec2(0.78, 0.3), 0.045, 0.0))) +
                 (1.0 - smoothstep(0.0, 0.05, seg(uv, vec2(0.5, 0.2), vec2(0.2, 0.36), 0.045, 0.0)));
    vec3 green = vec3(0.12, 0.26, 0.06) * (0.8 + 0.5 * uv.y);
    vec3 petal = vTint * (0.78 + 0.35 * length(d) / 0.2);
    col = mix(green, petal, head);
    col = mix(col, vec3(0.95, 0.62, 0.08), core);
    cover = max(max(stem, clamp(leaf, 0.0, 1.0)), head);
  } else if (k == 2) {
    // fern: arching rib with pinnate fronds
    float rib = uv.x - 0.5 - 0.22 * uv.y * uv.y * sign(sin(ph));
    float env = sin(clamp(uv.y, 0.0, 1.0) * 3.14159) * 0.42 * (1.0 - 0.35 * uv.y);
    float teeth = 0.5 + 0.5 * sin(uv.y * 46.0 + abs(rib) * 14.0);
    float frond = step(abs(rib), env * (0.45 + 0.55 * teeth)) * step(0.06, uv.y);
    float midrib = 1.0 - smoothstep(0.012, 0.022, abs(rib));
    cover = max(frond, midrib);
    col = vTint * (0.55 + 0.7 * uv.y) * (0.82 + 0.3 * teeth);
  } else if (k == 3) {
    // reed with a seed head on some plants
    float x = uv.x - 0.5 - 0.06 * sin(uv.y * 2.4 + ph);
    float blade = step(uv.y, 0.96) * (1.0 - smoothstep(0.02 * (1.0 - uv.y) + 0.004, 0.035 * (1.0 - uv.y) + 0.012, abs(x)));
    float seed = step(4.0, mod(ph, 6.0));
    vec2 d = vec2(x, (uv.y - 0.82) * 0.34);
    float head = seed * (1.0 - smoothstep(0.035, 0.05, length(d * vec2(1.6, 1.0)))) * step(0.7, uv.y) * step(uv.y, 0.94);
    cover = max(blade, head);
    col = mix(vTint * (0.5 + 0.8 * uv.y), vec3(0.28, 0.16, 0.07), head);
  } else if (k == 5) {
    // ground-cover rosette: broad overlapping leaves fanning out of one point
    vec2 d = uv - vec2(0.5, 0.0);
    float best = 0.0;
    for (int i = 0; i < 5; i++) {
      float a = -1.35 + float(i) * 0.675 + (hash21(vec2(ph, float(i))) - 0.5) * 0.3;
      vec2 dir = vec2(sin(a), cos(a));
      float along = dot(d, dir);
      float across = abs(dot(d, vec2(dir.y, -dir.x)));
      float len = 0.55 + 0.35 * hash21(vec2(float(i), ph));
      float wdt = 0.17 * sin(clamp(along / len, 0.0, 1.0) * 3.14159) + 0.012;
      float inside = step(0.0, along) * step(along, len) * (1.0 - smoothstep(wdt * 0.8, wdt, across));
      if (inside > best) { best = inside; tone = along / len; }
    }
    cover = best;
    col = vTint * (0.5 + 0.8 * tone) * (0.85 + 0.3 * vnoise(uv * 18.0 + ph));
    col = mix(col, vec3(0.1, 0.32, 0.22) * (0.6 + 0.7 * tone), 0.35);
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
    // highland heather & golden gorse sprig cluster: multi-stemmed fanning sprigs with organic blossom panicles
    vec2 root = uv - vec2(0.5, 0.02);
    float sprig = 0.0;
    float bloomAmt = 0.0;
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float ang = -0.95 + fi * 0.38 + (hash21(vec2(ph, fi)) - 0.5) * 0.22;
      vec2 dir = vec2(sin(ang), cos(ang));
      float along = dot(root, dir);
      float curve = (hash21(vec2(fi + 4.0, ph)) - 0.5) * 0.18 * along * along;
      float across = abs(dot(root, vec2(dir.y, -dir.x)) - curve);
      float len = 0.56 + 0.34 * hash21(vec2(fi, ph * 1.3));
      float u = clamp(along / len, 0.0, 1.0);
      float needles = 0.5 + 0.5 * sin(along * 42.0 + fi * 2.1);
      float wdt = (0.048 * (1.0 - 0.65 * u) + 0.032 * needles * smoothstep(0.18, 0.85, u)) * step(0.0, along) * step(along, len);
      float sMask = 1.0 - smoothstep(wdt * 0.55, wdt, across);
      float panicle = smoothstep(0.46, 0.78, u) * (1.0 - smoothstep(0.92, 1.0, u)) * smoothstep(0.38, 0.72, vnoise(uv * 24.0 + vec2(ph + fi * 3.1)));
      if (sMask > sprig) {
        sprig = sMask;
        tone = u;
        bloomAmt = panicle;
      }
    }
    cover = sprig;
    float foliageVar = vnoise(uv * 19.0 + ph) * 0.6 + vnoise(uv * 7.0 + ph * 1.9) * 0.4;
    col = vTint * (0.42 + 0.58 * tone + 0.28 * foliageVar);
    float pick = fract(ph * 1.7);
    vec3 blossom = pick < 0.38 ? vec3(0.66, 0.42, 0.74) : pick < 0.68 ? vec3(0.92, 0.72, 0.20) : pick < 0.86 ? vec3(0.86, 0.56, 0.68) : vec3(0.94, 0.88, 0.66);
    col = mix(col, blossom * (0.82 + 0.32 * foliageVar), clamp(bloomAmt * 1.25, 0.0, 0.92));
  }
  if (cover < 0.5) discard;
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 n = normalize(vec3(0.0, 1.0, 0.0) + vec3((uv.x - 0.5) * 0.5, 0.0, 0.0));
  // a passing gust bends the blades over and shows their paler undersides: a light sheen that travels downwind
  col = mix(col, col * vec3(1.18, 1.16, 1.02) + vec3(0.03, 0.035, 0.015), vGust * uv.y * 0.85);
  vec3 lit = lightSurface(col, n, 0.44 + 0.56 * uv.y, 0.62, 0.66, view, vWorld);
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
  vec3 albedo = vTint * (0.7 + 0.5 * broad) * (0.86 + 0.2 * brush + 0.16 * (stroke - 0.5) + 0.1 * (fine - 0.5));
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
  // 6.0 uplift: real relief from the brush field (tussocks) plus a broad swell octave, so the meadow and slopes
  // shade with the sun like a sculpted, normal-mapped terrain instead of a flat painted sheet
  float e = 0.12;
  float h0 = vnoise(p * 2.4);
  float s0 = fbm(p * 0.6);
  vec2 tussock = vec2(vnoise(p * 2.4 + vec2(e, 0.0)) - h0, vnoise(p * 2.4 + vec2(0.0, e)) - h0) * 2.4;
  vec2 swell = vec2(fbm(p * 0.6 + vec2(e, 0.0)) - s0, fbm(p * 0.6 + vec2(0.0, e)) - s0) * 6.0;
  vec2 relief = tussock + swell;
  vec3 n = normalize(vNormal + vec3(relief.x, 0.0, relief.y));
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 lit = lightSurface(albedo, n, 0.9 + 0.1 * brush, 0.35, 0.0, view, vWorld);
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

void main() {
  vec2 p = vWorld.xz;
  float t = windTime;
  // Unconditional screen-footprint derivative LOD for alias-free alpine lake ripples.
  float foot = max(length(dFdx(p)), length(dFdy(p))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.10, 0.75, foot);
  float foamLod = 1.0 - smoothstep(0.18, 1.25, foot);

  // Exact signed depth below SEA_LEVEL (-0.55) matching terrain.ts, eliminating straight-line shore cuts
  float bedY = terrainShoreY(p);
  float waterDepth = max(0.0, -0.55 - bedY);

  // Dual-band directional spectral alpine lake swells + capillary breeze wavelets
  vec2 grad = vec2(0.0);
  float lostVar = 0.0;
  float crest = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float wl = 14.0 / pow(1.58, fi);
    float ang = -0.54 + fi * 2.399963;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * mix(0.45, 0.62, step(3.5, fi));
    float steep = mix(0.044, 0.028, fi / 7.0);
    float vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    float ph = k * dot(dir, p) - omega * t + fi * 1.61;
    float s = sin(ph);
    grad += dir * (steep * cos(ph) * exp(s * 0.30 - 0.14)) * vis;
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

  float calmNearShore = smoothstep(0.0, 0.85, waterDepth);
  vec3 n = normalize(vec3(-grad.x * (0.42 + 0.58 * calmNearShore), 1.0, -grad.y * (0.42 + 0.58 * calmNearShore)));
  vec3 view = normalize(cameraPosition - vWorld);
  float depth = smoothstep(0.0, 4.2, waterDepth);

  // Sierra measured two-way Beer-Lambert alpine mountain-lake optics (n = 1.333)
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosV = clamp(dot(n, view), 0.06, 1.0);
  float cosS = clamp(max(sunDir.y, 0.15), 0.15, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  float optDepth = min(waterDepth * 1.35, 12.0);
  vec3 T2 = exp(-sigmaA * (optDepth / cosTv + optDepth / cosTs));
  vec3 Tv = exp(-sigmaA * (optDepth / cosTv));

  vec3 shallow = vec3(0.11, 0.64, 0.60);
  vec3 deep = vec3(0.030, 0.36, 0.50);

  // Refracted golden alpine sand & gravel bed + true Jacobian optical focusing caustics
  vec2 bedP = p - n.xz * (min(waterDepth, 3.0) * 0.24) - sunDir.xz * (min(waterDepth, 3.0) / max(cosS, 0.25)) * 0.30;
  float pebble = vnoise(bedP * 2.6) * 0.6 + vnoise(bedP * 6.4) * 0.4;
  vec3 bedSand = mix(vec3(0.58, 0.48, 0.30), vec3(0.32, 0.36, 0.28), smoothstep(0.4, 2.8, waterDepth)) * (0.85 + 0.30 * pebble);
  float caustic = seaJacobianCaustic(bedP, t, waterDepth) * causticLod;
  vec3 bedLight = skyCol * 0.42 + sunCol * (0.68 + caustic * 1.05) * max(sunGain, 0.18);
  vec3 bedLit = bedSand * bedLight;

  // Diffuse skylight column backscatter + sunlit wave-crest translucency
  vec3 scatterTone = mix(shallow, deep, pow(depth, 0.72));
  vec3 scatterLight = mix(vec3(0.85), skyCol * 0.55 + sunCol * max(sunGain, 0.15) * 0.38 + vec3(0.28), 0.55);
  float sss = pow(clamp(dot(-view, sunDir), 0.0, 1.0), 3.0) * smoothstep(-0.1, 0.5, crest) * max(sunGain, 0.1) * 0.35;
  vec3 col = bedLit * T2 + scatterTone * scatterLight * (vec3(1.0) - Tv) + shallow * sunCol * sss;

  // Physical Schlick Fresnel (F0 = 0.02) + sky reflection
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 refl = reflect(-view, n);
  vec3 skyc = mix(mix(skyCol, fogCol, 0.35), skyCol * vec3(0.52, 0.72, 1.08), clamp(refl.y * 1.65, 0.0, 1.0));
  col = mix(col, skyc, clamp(fres * 0.72, 0.02, 0.68));
  // GU47 phase 4 (ibl_reflections): the far shore mirrored in the lake.
#ifdef SHORE_REFLECTION
  if (refl.z < -0.01) {
    float th = (-98.0 - vWorld.z) / refl.z;
    float hx = vWorld.x + refl.x * th;
    float hy = vWorld.y + refl.y * th;
    float crown = abs(sin(hx * 0.62 + 1.7 * vnoise(vec2(hx * 0.11, 2.0))));
    float pineK = step(0.45, vnoise(vec2(hx * 0.21, 7.3)));
    float treeTop = -0.55 + 4.2 + 2.6 * vnoise(vec2(hx * 0.05, 1.3)) + crown * mix(2.2, 4.0, pineK);
    float onShore = (1.0 - smoothstep(treeTop - 0.5, treeTop + 0.5, hy)) * smoothstep(-160.0, -60.0, -th) * step(0.0, th);
    float bank = 1.0 - smoothstep(-0.55 + 1.2, -0.55 + 2.4, hy);
    vec3 crownAlb = mix(vec3(0.2, 0.38, 0.14), vec3(0.09, 0.22, 0.12), pineK) * (0.8 + 0.35 * crown);
    vec3 shoreAlb = mix(crownAlb, vec3(0.3, 0.42, 0.16), bank);
    vec3 shoreLit = shoreAlb * (skyCol * 0.85 + sunCol * sunGain * 0.3);
    col = mix(col, mix(shoreLit, deep * 0.6, 0.2), onShore * 0.72);
  }
#endif
  // Variance-preserving GGX sun specular sparkle (alias-free toward the distant mountains)
  vec3 H = normalize(sunDir + view);
  float alphaEff = clamp(sqrt(0.0024 + lostVar * 2.2), 0.045, 0.52);
  float ggxSpec = min(seaGgxD(max(dot(n, H), 0.0), alphaEff) * fres * 0.55 * max(sunDir.y + 0.12, 0.0), 4.5);
  float broadPath = pow(max(dot(refl, sunDir), 0.0), 34.0) * 0.22;
  col += sunCol * (ggxSpec + broadPath) * calmNearShore * max(sunGain, 0.12);

  // Organic Voronoi bubble-edge shoreline foam hugging the true beach & cliff contour
  float cap0 = fbm(p * 1.05 + vec2(t * 0.12, -t * 0.09));
  float lap = 0.5 + 0.5 * sin(t * 1.25 - waterDepth * 6.4 + cap0 * 4.0);
  float voroLace = mix(0.52, seaVoronoiEdge(p * 1.45 + vec2(t * 0.16, -t * 0.11), t), foamLod);
  float shoreFoam = (1.0 - smoothstep(0.02, 0.58, waterDepth)) * (0.42 + 0.58 * lap) * (0.40 + 0.60 * voroLace);
  shoreFoam += (1.0 - smoothstep(0.0, 0.16, abs(waterDepth - (0.30 + 0.26 * lap)))) * 0.42 * voroLace;
  float foam = clamp(shoreFoam + wakeFoam * 0.80, 0.0, 0.88);
  vec3 foamTint = mix(vec3(0.94, 0.96, 0.92), mix(skyCol, sunCol, 0.35) + vec3(0.45), 0.35);
  col = mix(col, foamTint, foam);
  float alpha = smoothstep(0.0, 0.22, waterDepth) * mix(0.76, 0.98, smoothstep(0.0, 2.4, waterDepth));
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
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosV = clamp(dot(n, view), 0.06, 1.0);
  float cosS = clamp(max(sunDir.y, 0.16), 0.16, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  vec3 T2 = exp(-sigmaA * (streamDepth / cosTv + streamDepth / cosTs));
  vec3 Tv = exp(-sigmaA * (streamDepth / cosTv));

  float pebble = vnoise(wp * 4.5);
  vec3 bedCol = mix(vec3(0.46, 0.40, 0.24), vec3(0.32, 0.44, 0.28), pebble);
  float caustic = stJacobianCaustic(wp - n.xz * (streamDepth * 0.2), t, streamDepth) * causticLod;
  vec3 bedLit = bedCol * (skyCol * 0.45 + sunCol * (0.72 + caustic * 1.1) * max(sunGain, 0.18));

  vec3 deepC = vec3(0.06, 0.48, 0.52);
  vec3 shallowC = vec3(0.24, 0.72, 0.66);
  vec3 scatter = mix(shallowC, deepC, smoothstep(0.15, 0.85, streamDepth));
  vec3 col = bedLit * T2 + scatter * (vec3(1.0) - Tv) * 1.15;

  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 refl = reflect(-view, n);
  vec3 skyRefl = mix(mix(skyCol, fogCol, 0.28), vec3(0.55, 0.78, 0.92), clamp(refl.y * 1.2, 0.0, 1.0));
  col = mix(col, skyRefl, clamp(fres * 0.68, 0.03, 0.62));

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
  // phase 3: a fair-weather sky by day (clearSky): fewer clouds with brighter undersides; 0 keeps the dusk and night deck
  float cov = smoothstep(0.6 + 0.07 * clearSky, 0.76 + 0.05 * clearSky, c + 0.08 * fbm(cp * 4.0));
  cov *= smoothstep(0.0, 0.2, dir.y);
  float lit = clamp(0.55 + (c - cs) * 5.5, 0.0, 1.0);
  vec3 cloud = mix(mix(vec3(0.55, 0.64, 0.78), vec3(0.8, 0.87, 0.96), 0.55 * clearSky), vec3(1.25, 1.17, 1.02), lit) * cloudTint;
  cloud = mix(cloud, horizon * 1.05, smoothstep(0.1, 0.0, dir.y) * 0.8);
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
    float b = vnoise(wp.xz * 1.6 + wp.y * 1.1) * 0.6 + vnoise(wp.xz * 6.0 + wp.y * 4.0) * 0.4;
    float crevice = smoothstep(0.28, 0.62, b);
    float mossPatch = smoothstep(0.48, 0.80, vnoise(wp.xz * 2.4 + vec2(3.7, 8.1))) * clamp(n.y * 0.85 + 0.25, 0.0, 1.0);
    albedo = mix(vTint * (0.62 + 0.52 * b), vec3(0.22, 0.36, 0.13), mossPatch * 0.46);
    ao = 0.78 + 0.22 * crevice;
    wrap = 0.18;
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
void main() {
  vUv = uv;
  vSeed = tint.x;
  float t = windTime * 0.33 + tint.x * 40.0;
  vec3 c = position + vec3(sin(t * 1.3) * 1.6 + sin(windTime * 0.07 + tint.x * 9.0) * 3.0, sin(t * 0.9) * 0.8, cos(t * 1.1) * 1.4);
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
  float r = length(vUv - 0.5) * 2.0;
  float tw = 0.55 + 0.45 * sin(windTime * (1.2 + vSeed * 2.0) + vSeed * 60.0);
  float a = pow(1.0 - clamp(r, 0.0, 1.0), 2.2) * tw * 0.8;
  float fade = 1.0 - clamp(distance(cameraPosition, vWorld) / 90.0, 0.0, 1.0);
  outColor = vec4(vec3(1.0, 0.93, 0.62) * a * fade, a * fade);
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
