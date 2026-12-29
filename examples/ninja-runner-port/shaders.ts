/**
 * GLSL for the port's `material.custom` surfaces. The original's seven raw `ShaderMaterial`s (sky dome,
 * river, valley veil, Spiralorb ball, Spiralorb sparks, leaf spirit flames, particles) are ported
 * here (GLSL 300 es, `outColor`); its patched `MeshStandardMaterial`s (wind-swept grass, carved cliffs,
 * ink-washed Beast) become two self-contained lit shaders (`GROUND`, `SOLID`) that evaluate the
 * original's hemisphere + sun lights and distance fog inline. Uniform names avoid `time`/`opacity`
 * collisions with the engine prelude (`u_time`).
 */

const NOISE = /* glsl */ `
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
`;

/** Hemisphere (sky #d3ebf3 / ground #80715b, 1.2) + sun (#ffe3b1, 3.0) and the original's linear fog. */
const LIGHT_AND_FOG = /* glsl */ `
vec3 shade(vec3 albedo, vec3 N) {
  vec3 sunDir = normalize(vec3(-40.0, 67.0, 31.0));
  vec3 skyC = vec3(0.651, 0.831, 0.896);
  vec3 groundC = vec3(0.216, 0.165, 0.105);
  vec3 hemi = mix(groundC, skyC, N.y * 0.5 + 0.5) * 1.2;
  vec3 sun = vec3(1.0, 0.768, 0.440) * 3.0 * max(dot(N, sunDir), 0.0);
  return albedo * (hemi + sun) * (1.0 / 3.14159265);
}
vec3 applyFog(vec3 color, vec3 world) {
  vec3 fogC = mix(vec3(0.462, 0.578, 0.552), vec3(0.216, 0.323, 0.246), fogMix);
  float near = mix(135.0, 75.0, fogMix);
  float far = mix(510.0, 320.0, fogMix);
  float f = clamp((length(cameraPosition - world) - near) / (far - near), 0.0, 1.0);
  return mix(color, fogC, f);
}
`;

export const GROUND_VERTEX = /* glsl */ `
attribute vec3 tone;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vTone;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  vTone = tone;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const GROUND_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vTone;
out vec4 outColor;
${NOISE}
${LIGHT_AND_FOG}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  float n = fbm(vWorld.xz * 0.42);
  float speck = vnoise(vWorld.xz * 3.1);
  float moss = smoothstep(0.54, 0.78, fbm(vWorld.xz * 0.19 + vec2(3.7, -5.1))) * smoothstep(0.65, 0.95, N.y);
  vec3 base = mix(vTone, vTone * vec3(0.72, 0.88, 0.68), moss * 0.42);
  vec3 albedo = base * (0.78 + 0.34 * n) * (0.94 + 0.12 * speck);
  float wet = pow(1.0 - max(0.0, dot(N, V)), 3.0) * 0.08 * smoothstep(0.4, 0.9, n);
  outColor = vec4(applyFog(shade(albedo, N) + vec3(0.72, 0.82, 0.96) * wet, vWorld), 1.0);
}`;

export const SOLID_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
out vec3 vObject;
void main() {
  vObject = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SOLID_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec3 vObject;
out vec4 outColor;
${NOISE}
${LIGHT_AND_FOG}
void main() {
  vec3 N = normalize(vNormal);
  if (dot(N, cameraPosition - vWorld) < 0.0) N = -N;
  float grain = 0.9 + 0.2 * vnoise(vObject.xz * 7.0 + vObject.y * 3.0);
  vec3 lit = shade(baseColor * grain, N) + glowColor * glow;
  outColor = vec4(applyFog(lit, vWorld), solidAlpha);
}`;

/** Original sky dome: gradient, three-octave clouds, sun disc (`sunDirection`). */
export const SKY_VERTEX = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAGMENT = /* glsl */ `
in vec3 vDir;
out vec4 outColor;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  // GU47 NR-05: zenith / horizon / glow / cloud tints come from the district look table; the defaults in
  // materials.ts (ORIGINAL_SKY) are the original constants, so ?look=original renders unchanged.
  vec3 c = mix(skyHorizon, skyZenith, pow(up, 0.52));
  vec2 q = d.xz / max(0.08, d.y) * 1.2;
  float cl = vnoise(q) + vnoise(q * 2.1) * 0.5 + vnoise(q * 4.5) * 0.2;
  float cloud = smoothstep(0.96, 1.28, cl) * smoothstep(0.06, 0.24, up);
  c = mix(c, skyCloud, cloud * 0.46);
  float sd = max(0.0, dot(d, sunDirection));
  float s = pow(sd, 700.0);
  c += skyGlow * s * 1.5;
  // Low-sun horizon glow (zero at the original's default strength).
  c += skyGlow * pow(sd, 9.0) * skyGlowWide * (1.0 - up);
  // Stars above 15 degrees, thinned by the clouds; a moon disc with a soft halo.
  float above = smoothstep(0.22, 0.4, d.y);
  vec2 sq = floor(d.xz / max(0.2, d.y) * 260.0);
  float star = step(0.9965, hash21(sq)) * (0.55 + 0.45 * hash21(sq + 7.3));
  c += vec3(0.85, 0.9, 1.0) * star * skyStars * above * (1.0 - cloud);
  float md = max(0.0, dot(d, moonDirection));
  c += vec3(0.92, 0.95, 1.0) * (smoothstep(0.9993, 0.9996, md) * 1.6 + pow(md, 90.0) * 0.18) * skyMoon;
  outColor = vec4(c, 1.0);
}`;

/** Sierra-grade physical river & valley lake: multi-wave vertex swell, Sierra Beer-Lambert clear-water optics,
 *  6-octave directional spectral slopes with screen-footprint derivative LOD, Jacobian shallow caustics,
 *  dielectric Schlick Fresnel twilight/moon reflections, GGX glint, and Voronoi bubble-edge foam. */
export const WATER_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vec3 p = position;
  float w1 = sin(p.z * 0.42 + p.x * 0.19 + waterTime * 1.35) * 0.022;
  float w2 = sin(p.x * 0.78 - p.z * 0.36 - waterTime * 1.10) * 0.014;
  float w3 = sin((p.z - p.x) * 1.35 + waterTime * 1.85) * 0.008;
  float w4 = sin((p.x * 1.65 + p.z * 0.92) - waterTime * 1.55) * 0.005;
  p.y += w1 + w2 + w3 + w4;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const WATER_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
${NOISE}
vec2 nrHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float nrVoronoiEdge(vec2 p, float t) {
  vec2 base = floor(p);
  vec2 cell = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 rnd = nrHash22(base + g);
      vec2 pt = g + 0.5 + 0.36 * sin(t * 0.8 + 6.2831853 * rnd);
      float dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
float nrJacobianCaustic(vec2 p, float t) {
  vec2 p1 = p * 1.12 + vec2(t * 0.34, -t * 0.22);
  vec2 p2 = p * 1.68 + vec2(-t * 0.28, t * 0.35);
  vec2 p3 = vec2(p.x * 0.80 - p.y * 0.60, p.x * 0.60 + p.y * 0.80) * 2.18 + vec2(t * 0.38, t * 0.21);
  float s1 = sin(p1.x + cos(p1.y * 0.95));
  float c1 = cos(p1.x + cos(p1.y * 0.95));
  float s2 = sin(p2.y - cos(p2.x * 1.05));
  float c2 = cos(p2.y - cos(p2.x * 1.05));
  float s3 = sin(p3.x * 0.88 + p3.y * 0.88);
  float divX = -0.34 * s1 - 0.23 * c2 * 0.72 - 0.17 * s3;
  float divZ = -0.31 * s2 - 0.22 * c1 * 0.68 - 0.17 * s3;
  float crossXZ = 0.19 * (c1 * s2 - s1 * c2);
  float detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  float focus = clamp(1.0 / detJ - 0.72, 0.0, 2.0);
  float web = 1.0 - smoothstep(0.02, 0.21, nrVoronoiEdge(p * 0.9 + vec2(c1, s2) * 0.16, t * 0.85));
  return focus * (0.45 + 0.85 * web);
}
void main() {
  // Uniform control flow: screen-footprint derivative LOD before any branch.
  vec2 pxStep = abs(dFdx(vWorld.xz)) + abs(dFdy(vWorld.xz));
  float pxFoot = max(length(pxStep), 1e-4);

  // 6-octave directional spectral wave slopes advected along the mountain river current (zero horizon moire).
  vec2 xz = vec2(vWorld.x - waterTime * 0.42, vWorld.z + waterTime * 0.85);
  vec2 slope = vec2(0.0);
  float filteredVar = 0.0;
  float angle = 0.52;
  float freq = 0.48;
  float amp = 0.092;
  float spd = 1.12;
  for (int i = 0; i < 6; i++) {
    vec2 dir = vec2(sin(angle), cos(angle));
    float lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    float ph = dot(dir, xz) * freq - waterTime * spd;
    float w = exp(sin(ph) - 1.0);
    float kAmp = freq * amp;
    slope += dir * (w * cos(ph) * kAmp * lod);
    filteredVar += (1.0 - lod) * kAmp * kAmp;
    angle += 1.11;
    freq *= 1.54;
    amp *= 0.62;
    spd *= 1.15;
  }
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(mix(vec3(-0.5, 0.8, 0.3), waterKey, waterSky));

  // Dielectric Schlick Fresnel (IOR 1.333 -> F0 = 0.02): keeps mid-view deep emerald-teal, sky only at grazing angles.
  float ndv = max(dot(N, V), 0.001);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  // Organic mossy cobble river depth: shallower riffle shoals (~0.45 m) -> deep emerald valley lake (~3.8 m).
  float shoalNoise = fbm(vWorld.xz * 0.032 + vec2(4.1, -2.7));
  float depth = mix(0.55 + shoalNoise * 2.45, 2.35 + shoalNoise * 2.25, waterLake * 0.65);

  // Sierra measured two-way Beer-Lambert clear-water absorption [0.298, 0.058, 0.044].
  vec3 SIGMA = vec3(0.298, 0.058, 0.044);
  float cosView = max(V.y, 0.08);
  float sinT2 = (1.0 - cosView * cosView) / 1.776889;
  float cosT = sqrt(max(1.0 - sinT2, 0.08));
  float pathUp = depth / cosT;
  float pathDown = depth / max(L.y, 0.18);
  vec3 T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  vec3 T_view = exp(-SIGMA * pathUp);

  // Refracted mossy granite riverbed + Jacobian shallow-water caustics.
  vec2 bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.22)) + N.xz * (depth * 0.30);
  float cobble = fbm(bedXZ * 0.28) * 0.65 + vnoise(bedXZ * 1.4) * 0.35;
  vec3 riverBed = mix(vec3(0.06, 0.10, 0.09), vec3(0.22, 0.24, 0.18), cobble);
  float causticLod = smoothstep(0.65, 0.12, pxFoot * 0.44);
  float causticMask = smoothstep(0.08, 0.45, depth) * exp(-depth * 0.48) * causticLod;
  float caustic = nrJacobianCaustic(bedXZ * 0.46, waterTime * 1.05) * causticMask;
  vec3 keyTone = mix(vec3(0.95, 0.96, 1.0), mix(vec3(0.75, 0.85, 1.0), waterHorizon * 1.25, 0.65), waterSky);
  vec3 bedLit = riverBed * (vec3(0.14, 0.20, 0.22) + keyTone * (0.48 * max(L.y, 0.12) + caustic * 0.92));

  // Deep emerald-teal mountain river volume scatter (prevents salmon slab look at sunset).
  vec3 deepScatter = mix(vec3(0.018, 0.095, 0.085), vec3(0.015, 0.082, 0.105), waterLake);
  vec3 transmitted = bedLit * T_twoWay + deepScatter * (1.0 - T_view);

  // Grazing Fresnel sky reflection: deep zenith overhead, warm dusk/moon horizon at low angles.
  vec3 R = reflect(-V, N);
  float ry = max(R.y, 0.01);
  vec3 origSky = mix(vec3(0.12, 0.26, 0.30), vec3(0.05, 0.14, 0.18), smoothstep(0.02, 0.55, ry));
  vec3 duskSky = mix(waterHorizon * mix(0.72, 0.42, waterLake), waterZenith * 0.42, smoothstep(0.02, 0.55, ry));
  vec3 skyRef = mix(origSky, duskSky, waterSky);

  // GGX sun/moon specular glint with screen-LOD roughness broadening (zero horizon flicker).
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float rough = clamp(0.036 + sqrt(filteredVar) * 0.15, 0.036, 0.38);
  float a2 = rough * rough;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  float ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  vec3 specCol = mix(vec3(0.95, 0.98, 1.0), mix(waterHorizon * 1.15, vec3(0.92, 0.96, 1.0), 0.35), waterSky);
  vec3 glint = specCol * min(ggxD * F * 0.22, 2.8) * smoothstep(0.0, 0.12, L.y);
  // Subtle moon/dusk ripple shimmer path.
  float shimmer = pow(max(dot(R, L), 0.0), 28.0) * (0.14 + 0.24 * length(slope));
  glint += specCol * shimmer * 0.45;

  // Preserve deep-teal dominance at steep/mid camera angles (F3 GPU QA: no flat salmon slabs).
  float reflMix = clamp(F * mix(0.88, 0.62, waterLake), 0.0, 0.92);
  vec3 col = mix(transmitted, skyRef, reflMix) + glint;

  // Voronoi bubble-edge riffle & shallow-shoal foam.
  float foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  float vor = nrVoronoiEdge(vec2(vWorld.x * 0.82 - waterTime * 0.35, vWorld.z * 0.65 + waterTime * 0.62), waterTime * 0.78);
  float bubbleWeb = 1.0 - smoothstep(0.03, 0.22, vor);
  float shoalMask = (1.0 - smoothstep(0.55, 1.15, depth)) * (1.0 - waterLake * 0.55);
  float crestFoam = smoothstep(0.27, 0.52, length(slope)) * 0.42;
  float foam = clamp((shoalMask * 0.68 + crestFoam) * bubbleWeb * foamLod, 0.0, 0.78);
  vec3 foamLit = vec3(0.86, 0.93, 0.94) * (mix(vec3(0.32), waterHorizon * 0.55 + vec3(0.18), waterSky));
  col = mix(col, foamLit, foam * 0.72);

  outColor = vec4(col, 0.95);
}`;

/** Original valley waterfall veil (additive-free translucent sheet). */
export const FALLS_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const FALLS_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  // Falling water: narrow vertical strands (high across, low along) racing down, fine fast streaks inside them and
  // foam bursts, with translucent gaps between strands (the old 52 x 7 noise read as one blurry white sheet).
  vec2 q = vec2(vUv.x * 96.0, vUv.y * 3.2 + fallsTime * 3.4);
  float n = (vnoise(q) + vnoise(q * vec2(2.3, 1.6)) * 0.5 + vnoise(q * vec2(5.2, 2.9)) * 0.25) / 1.75;
  float strand = smoothstep(0.32, 0.78, n);
  float veins = pow(vnoise(vec2(vUv.x * 240.0, vUv.y * 1.4 + fallsTime * 4.6)), 3.0);
  float foam = smoothstep(0.62, 0.92, vnoise(vec2(vUv.x * 34.0, vUv.y * 14.0 + fallsTime * 7.0)));
  n = clamp(strand * 0.85 + foam * 0.35, 0.0, 1.0);
  // GU47 phase 6 (fallsSoft = 1, evening only): ragged side edges, a white lip at the crest and a mist foot instead of
  // the hard-edged 4.6.2 card; fallsSoft = 0 keeps the 4.6.2 sheet exactly.
  float rag = (vnoise(vec2(vUv.y * 9.0 + fallsTime * 1.2, 3.0)) - 0.5) * 0.08 * fallsSoft;
  float ew = mix(0.04, 0.16, fallsSoft);
  float edge = smoothstep(0.0, ew, vUv.x + rag) * smoothstep(0.0, ew, 1.0 - vUv.x + rag);
  float foot = mix(1.0, smoothstep(0.0, 0.22, vUv.y), fallsSoft);
  float lip = fallsSoft * smoothstep(0.93, 0.99, vUv.y);
  vec3 c = mix(vec3(0.12, 0.32, 0.36), vec3(0.92, 0.97, 0.98), clamp(n * 0.8 + veins * 0.5, 0.0, 1.0));
  c = mix(c, vec3(0.96, 0.98, 0.97), lip * 0.7 + fallsSoft * (1.0 - foot) * 0.5);
  float top = mix(1.0, 1.0 - smoothstep(0.985, 1.0, vUv.y) * 0.6, fallsSoft);
  outColor = vec4(c, edge * top * mix(1.0, 0.35 + 0.65 * foot, fallsSoft) * (0.42 + 0.5 * n + 0.15 * veins));
}`;

/** Original Spiralorb ball: banded swirl + rim, additive. */
export const BALL_VERTEX = /* glsl */ `
out vec3 vP;
out vec3 vN;
out vec3 vV;
void main() {
  vP = position;
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

export const BALL_FRAGMENT = /* glsl */ `
in vec3 vP;
in vec3 vN;
in vec3 vV;
out vec4 outColor;
void main() {
  float bands = sin(atan(vP.z, vP.x) * 7.0 + vP.y * 37.0 - ballTime * 24.0);
  float swirl = pow(0.5 + 0.5 * bands, 5.0);
  float rim = pow(1.0 - abs(dot(normalize(vN), vV)), 2.0);
  vec3 col = mix(vec3(0.015, 0.23, 1.0), vec3(0.65, 1.0, 1.0), swirl * 0.85 + rim * 0.4);
  outColor = vec4(col * (1.2 + swirl), (0.48 + swirl * 0.4 + rim * 0.12) * ballOpacity);
}`;

/** Form aura: a rim-lit flickering shell (the interior stays clear so the runner shows through), additive. */
export const AURA_FRAGMENT = /* glsl */ `
in vec3 vP;
in vec3 vN;
in vec3 vV;
out vec4 outColor;
void main() {
  float rim = pow(1.0 - abs(dot(normalize(vN), vV)), 2.4);
  float flame = 0.5 + 0.5 * sin(vP.y * 9.0 - auraTime * 7.0 + sin(atan(vP.z, vP.x) * 5.0 + auraTime * 2.0) * 1.7);
  float k = (0.25 + 0.75 * rim) * (0.55 + 0.45 * flame) * auraStrength;
  outColor = vec4(auraColor * (0.7 + 0.6 * flame), clamp(k * rim * 1.5 + k * 0.08, 0.0, 1.0));
}`;

/** Original Spiralorb sparks: points orbiting the hand, seeded by `seed`. */
export const SPARKS_VERTEX = /* glsl */ `
attribute vec3 seed;
out float vAlpha;
void main() {
  float a = seed.x * 6.283 + sparkTime * 9.0;
  float r = 0.1 + seed.y * 0.24;
  // position is all zeros for this pool; reading it keeps a_position active so the draw is not skipped (5.0.2 binding validation).
  vec3 p = vec3(cos(a) * r, (seed.z - 0.5) * 0.35, sin(a) * r) + position;
  vAlpha = (1.0 - seed.y) * sparkStrength;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min(8.0, (3.0 + seed.z * 5.0) * 70.0 / max(0.5, -mv.z));
}`;

export const SPARKS_FRAGMENT = /* glsl */ `
in float vAlpha;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  outColor = vec4(0.3, 0.8, 1.0, max(0.0, 1.0 - d) * vAlpha);
}`;

/** Original leaf spirit flames: textured billboards fading with distance to the runner. */
export const FLAME_VERTEX = /* glsl */ `
attribute float aAlive;
attribute float aDistance;
out float vFade;
void main() {
  float d = aDistance - runnerS;
  vFade = aAlive * smoothstep(-3.0, 0.0, d) * (1.0 - smoothstep(90.0, 120.0, d));
  vec3 p = position;
  p.y += sin(flameTime * 3.0 + aDistance) * 0.12;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(150.0 * (0.9 + 0.04 * sin(flameTime * 4.0 + aDistance)) / max(1.0, -mv.z), 2.0, 64.0);
}`;

export const FLAME_FRAGMENT = /* glsl */ `
in float vFade;
out vec4 outColor;
void main() {
  vec4 tex = texture(flameMap, gl_PointCoord);
  float a = tex.a * vFade;
  if (a < 0.02) discard;
  outColor = vec4(tex.rgb, a);
}`;

/** Original particle pool: round soft points with per-point size, colour and alpha, additive. */
export const PARTICLE_VERTEX = /* glsl */ `
attribute vec3 tone;
attribute float aSize;
attribute float aAlpha;
out vec3 vColor;
out float vAlpha;
void main() {
  vColor = tone;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(95.0, aSize * pixelRatio * 320.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

export const PARTICLE_FRAGMENT = /* glsl */ `
in vec3 vColor;
in float vAlpha;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - d), 1.6) * vAlpha;
  if (a < 0.005) discard;
  outColor = vec4(vColor, a);
}`;

/** Katana / gale-blade crescent slash ribbon: sumi-indigo body with forged-steel outer edge glint. */
export const SLASH_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SLASH_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  float head = clamp(slashProgress * 1.35, 0.0, 1.25);
  float sweep = smoothstep(head - 0.78, head - 0.06, vUv.x) * (1.0 - smoothstep(head - 0.04, head + 0.06, vUv.x));
  float streak = 0.65 + 0.35 * vnoise(vec2(vUv.x * 16.0 - slashTime * 18.0, vUv.y * 5.0));
  float blade = smoothstep(0.22, 0.90, vUv.y) * (1.0 - smoothstep(0.93, 1.0, vUv.y));
  float glint = smoothstep(0.70, 0.94, vUv.y);
  // 6.4.2 Crisp metallic spark flecks crackling along the forged blade arc.
  float sparkNoise = vnoise(vec2(vUv.x * 42.0 - slashTime * 28.0, vUv.y * 18.0));
  float sparks = smoothstep(0.78, 0.96, sparkNoise) * smoothstep(0.55, 0.95, vUv.y);
  vec3 col = mix(slashInk * 0.85, slashEdge * 1.95, glint * 0.88 + 0.12 * streak);
  col += vec3(1.0, 0.86, 0.52) * sparks * 2.4;
  float alpha = clamp(sweep * blade * streak * (1.2 - slashProgress * 0.55) + sparks * sweep * 0.6, 0.0, 1.0);
  if (alpha < 0.01) discard;
  outColor = vec4(col, alpha);
}`;

/**
 * Rain puddles on the street: the same clouds as the sky above, the dark line of the roofs, slow ripples, and wet stone
 * around a soft shore. The brightness stays near that of the cobbles: a pale puddle among dark joints is a flashing hazard
 * at this speed. A true mirror at this camera height would show only the violet upper sky, a flat patch, so the
 * reflection is composed: horizon glow at the far side, blue nearer, gables hanging in from both sides of the street.
 * uv.x is 1 inside a puddle and 0 at its edge; uv.y runs from -1 to 1 across it.
 */
export const PUDDLE_VERTEX = /* glsl */ `
out vec3 vWorld;
out float vDepth;
out float vSide;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vDepth = uv.x;
  vSide = uv.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const PUDDLE_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in float vDepth;
in float vSide;
out vec4 outColor;
${NOISE}
void main() {
  vec2 p = vWorld.xz;
  float h = vnoise(p * 2.3 + puddleTime * 0.35);
  vec2 slope = vec2(vnoise(p * 2.3 + puddleTime * 0.35 + vec2(0.15, 0.0)) - h, vnoise(p * 2.3 + puddleTime * 0.35 + vec2(0.0, 0.15)) - h);
  vec3 N = normalize(vec3(-slope.x * 0.14, 1.0, -slope.y * 0.14));
  vec3 V = normalize(cameraPosition - vWorld);
  float facing = clamp(dot(N, V), 0.0, 1.0);
  vec3 d = reflect(-V, N);
  float up = clamp(d.y, 0.0, 1.0);
  // The sky as it is drawn, kept to its pink and orange part: the zenith alone is a pure blue that looks like paint.
  vec3 sky = mix(puddleHorizon, puddleZenith, pow(min(up, 0.42), 0.52));
  vec2 q = d.xz / max(0.08, d.y) * 1.2;
  float cl = vnoise(q * 0.6) + vnoise(q * 1.3) * 0.7;
  sky = mix(sky, puddleCloud, smoothstep(0.85, 1.2, cl) * 0.35);
  float along = dot(p, puddleStreet) * 0.62 + sign(vSide) * 0.31;
  float gable = abs(fract(along) - 0.5) * 2.0;
  float inward = abs(vSide) + slope.x * 0.35 + slope.y * 0.2;
  float houses = smoothstep(-0.03, 0.05, inward - (0.42 + 0.22 * gable));
  sky = mix(sky, vec3(0.15, 0.1, 0.09), houses * 0.9);
  sky = mix(vec3(dot(sky, vec3(0.2126, 0.7152, 0.0722))), sky, 0.75);
  // Seen from above the stones show through; far out the water mirrors.
  float mirror = pow(1.0 - facing, 2.0);
  vec3 water = vec3(0.01) + sky * (0.16 + 0.3 * mirror);
  water *= min(1.0, 0.26 / max(dot(water, vec3(0.2126, 0.7152, 0.0722)), 1e-4));
  float shore = vDepth + (fbm(p * 1.7) - 0.45) * 0.35 + (vnoise(p * 7.0) - 0.5) * 0.12;
  float soft = clamp(fwidth(shore), 0.02, 0.2);
  float edge = smoothstep(0.38 - soft, 0.38 + soft, shore);
  float wet = smoothstep(0.12, 0.36, shore) * 0.4;
  float alpha = mix(wet, mix(0.54, 0.85, mirror), edge);
  if (alpha < 0.01) discard;
  outColor = vec4(mix(vec3(0.03, 0.024, 0.022), water, edge), alpha);
}`;

/** Calligraphy seal targeting ring under the next lane rival (`threat-0`). */
export const THREAT_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const THREAT_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = (vUv - vec2(0.5)) * 2.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float brush = 0.78 + 0.22 * sin(ang * 4.0 + ringTime * 3.2) * cos(ang * 3.0 - ringTime * 1.8);
  float outer = smoothstep(0.68, 0.78, r) * (1.0 - smoothstep(0.88, 0.97, r));
  float inner = smoothstep(0.36, 0.42, r) * (1.0 - smoothstep(0.46, 0.52, r));
  float ticks = step(0.65, cos(ang * 4.0 - ringTime * 2.2)) * smoothstep(0.52, 0.58, r) * (1.0 - smoothstep(0.68, 0.74, r));
  float mask = clamp(outer * brush + inner * 0.65 + ticks * 0.75, 0.0, 1.0);
  if (mask < 0.04) discard;
  vec3 col = mix(inkColor, ringColor * (1.05 + 0.55 * glow), clamp(outer + ticks * 0.8, 0.0, 1.0));
  outColor = vec4(col, clamp(mask * (0.68 + 0.28 * glow), 0.0, 1.0));
}`;

/** 6.4.2 Swirling 3D-tumbling pink sakura cherry-blossom petals drifting across the village & Japanese rooftops. */
export const SAKURA_PETALS_VERTEX = /* glsl */ `
out vec2 vUv;
out float vSeed;
out float vBacklit;
out float vNear;
void main() {
  float seed = normal.z;
  vec3 span = vec3(34.0, 12.5, 34.0);
  float t = sakuraTime * (0.55 + fract(seed * 7.1) * 0.55);
  // Sweeping sakura wind gusts with gentle helical cross-swirl and slow downward flutter.
  vec3 drift = vec3(
    sin(t * 0.85 + seed * 19.3) * 2.8 + t * 1.45,
    -t * (1.15 + fract(seed * 3.7) * 0.65) + sin(t * 2.4 + seed * 11.1) * 0.45,
    cos(t * 0.72 + seed * 29.7) * 2.4 - t * 0.85
  );
  vec3 raw = position + drift;
  vec3 wrapped = mod(raw - sakuraCenter + span * 0.5, span) - span * 0.5;
  vec3 center = sakuraCenter + vec3(wrapped.x, wrapped.y + 3.2, wrapped.z);
  // 3D tumbling petal basis so each blossom flutters organically in light instead of flat camera billboards.
  float yaw = sakuraTime * (1.8 + seed * 2.4) + seed * 17.0;
  float pitch = sin(sakuraTime * (2.6 + seed * 2.1) + seed * 9.3) * 1.15;
  vec3 right = vec3(cos(yaw), sin(pitch) * 0.65, sin(yaw));
  vec3 up = normalize(cross(right, vec3(-sin(yaw) * 0.4, cos(pitch), cos(yaw) * 0.4)));
  float sz = mix(0.085, 0.165, fract(seed * 13.7));
  // A white petal right at the lens is a flash across half the sky, so petals fade out before they get there.
  vNear = smoothstep(5.0, 10.0, distance(cameraPosition, center));
  sz *= step(0.001, vNear);
  vec3 worldPos = center + right * (normal.x * sz * 1.28) + up * (normal.y * sz);
  vUv = uv;
  vSeed = seed;
  vec3 pN = normalize(cross(right, up));
  vec3 V = normalize(cameraPosition - worldPos);
  vBacklit = 0.45 + 0.55 * abs(dot(pN, V));
  gl_Position = modelViewProjectionMatrix * vec4(worldPos, 1.0);
}`;

export const SAKURA_PETALS_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vSeed;
in float vBacklit;
in float vNear;
out vec4 outColor;
void main() {
  // Organic notched cherry-blossom petal SDF (tapered base at v=0, soft heart notch at v=1).
  vec2 p = vUv * 2.0 - 1.0;
  float widthProfile = mix(0.32, 0.92, smoothstep(-1.0, 0.25, p.y)) * (1.0 - smoothstep(0.55, 1.0, p.y) * 0.45);
  float notch = smoothstep(0.42, 0.95, p.y) * exp(-pow(p.x * 4.2, 2.0)) * 0.36;
  float d = length(vec2(p.x / max(widthProfile, 0.08), p.y + notch));
  if (d > 1.0) discard;
  float edge = 1.0 - smoothstep(0.76, 1.0, d);
  vec3 baseBlush = vec3(1.0, 0.90, 0.94);
  vec3 midSakura = mix(vec3(1.0, 0.62, 0.78), vec3(1.0, 0.74, 0.86), fract(vSeed * 5.3));
  vec3 tipRose = vec3(0.95, 0.38, 0.62);
  vec3 col = mix(baseBlush, midSakura, smoothstep(-0.7, 0.35, p.y));
  col = mix(col, tipRose, smoothstep(0.35, 0.95, p.y) * 0.52);
  // Warm sunlit evening rim translucency so pink sakura petals pop against indigo kawara rooftops.
  col *= (0.95 + 0.55 * vBacklit);
  outColor = vec4(col, edge * sakuraStrength * 0.92 * vNear);
}`;

/** 6.4.2 Glowing backlit 3D parallax shoji lantern windows mounted on village machiya & rooftop pavilions. */
export const SHOJI_WINDOW_VERTEX = /* glsl */ `
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SHOJI_WINDOW_FRAGMENT = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  // Local tangent frame on the vertical shoji facade for true 3D interior room parallax.
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 B = cross(N, T);
  vec3 vTan = vec3(dot(V, T), dot(V, B), max(dot(V, N), 0.18));
  float roomDepth = 0.62;
  vec2 parUv = vUv - (vTan.xy / vTan.z) * (roomDepth * 0.35);
  // Per-window hash so neighboring pavilions vary warm lantern position & glow warmth.
  float winSeed = hash21(floor(vWorld.xz * 0.25) + vec2(floor(vWorld.y * 0.4), 3.7));
  float lanternX = 0.34 + 0.32 * winSeed;
  float lanternY = 0.52 + 0.18 * fract(winSeed * 5.7);
  // Hanging glowing paper lantern (andon/chochin) + soft interior silhouette depth behind shoji paper.
  float dLantern = length((parUv - vec2(lanternX, lanternY)) * vec2(1.0, 0.78));
  float lanternCore = exp(-pow(dLantern * 4.4, 2.0));
  float roomGlow = exp(-pow(dLantern * 1.65, 2.0));
  // Recessed interior shadow silhouette (curved bonsai/bamboo screen shifted by 3D parallax).
  float screenWave = sin(parUv.x * 16.0 + winSeed * 12.0 + sin(parUv.y * 7.0) * 0.6);
  float interiorShadow = smoothstep(0.55, 0.85, screenWave) * (1.0 - smoothstep(0.25, 0.88, parUv.y)) * 0.28;
  // Washi handmade paper fiber texture + subtle warm candle breath.
  float fiber = 0.90 + 0.10 * fbm(vUv * 18.0 + vec2(winSeed * 9.0, 1.3));
  float breathe = 0.92 + 0.08 * sin(shojiTime * (2.2 + winSeed * 2.5) + winSeed * 27.0);
  // Authentic Japanese hinoki cedar kumiko shoji lattice (3 cols x 4 rows + outer frame sash).
  vec2 grid = abs(fract(vUv * vec2(3.0, 4.0)) - 0.5);
  float barX = 1.0 - smoothstep(0.42, 0.47, grid.x);
  float barY = 1.0 - smoothstep(0.43, 0.48, grid.y);
  float frame = smoothstep(0.055, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 0.945, vUv.x))
    * smoothstep(0.06, 0.085, vUv.y) * (1.0 - smoothstep(0.915, 0.94, vUv.y));
  float paneMask = barX * barY * frame;
  vec3 cedarWood = vec3(0.09, 0.048, 0.028);
  vec3 warmPaper = mix(vec3(1.0, 0.50, 0.16), vec3(1.0, 0.86, 0.52), clamp(roomGlow * 0.75 + lanternCore * 0.65, 0.0, 1.0));
  vec3 backlit = warmPaper * (0.48 + 0.95 * roomGlow + 1.35 * lanternCore) * (1.0 - interiorShadow) * fiber * breathe * shojiGlow;
  vec3 col = mix(cedarWood, backlit, paneMask);
  // Distance fog fade so distant houses stay cohesive with the evening atmosphere.
  float dist = length(cameraPosition - vWorld);
  float fogF = clamp((dist - 85.0) / 260.0, 0.0, 0.82);
  col = mix(col, vec3(0.28, 0.24, 0.30), fogF);
  outColor = vec4(col, 1.0);
}`;

/** 6.4.2 Crisp sparking blade-clash burst (radial metallic spark needles + cross-star katana glint). */
export const BLADE_CLASH_VERTEX = /* glsl */ `
out vec2 vUv;
out float vSeed;
out float vFade;
void main() {
  float seed = normal.z;
  float p = clamp(clashProgress, 0.0, 1.0);
  // Radial burst direction encoded in position (unit dir on sphere) + quad corner in normal.xy.
  vec3 dir = normalize(position + vec3(1e-5));
  float speed = mix(1.4, 3.6, fract(seed * 7.3));
  float travel = (1.0 - pow(1.0 - p, 2.2)) * speed;
  vec3 center = dir * travel;
  // Align needle quad along radial velocity and perpendicular to camera view.
  vec3 worldCenter = (modelMatrix * vec4(center, 1.0)).xyz;
  vec3 toCam = normalize(cameraPosition - worldCenter);
  vec3 axisL = normalize(mat3(modelMatrix) * dir);
  vec3 axisW = normalize(cross(toCam, axisL) + vec3(1e-4, 0.0, 0.0));
  float len = mix(0.28, 0.62, fract(seed * 3.7)) * (1.0 - p * 0.65);
  float wid = mix(0.022, 0.048, seed) * (1.0 - p * 0.45);
  vec3 worldPos = worldCenter + axisL * (normal.x * len) + axisW * (normal.y * wid);
  vUv = uv;
  vSeed = seed;
  vFade = (1.0 - smoothstep(0.55, 1.0, p)) * smoothstep(0.0, 0.08, p);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}`;

export const BLADE_CLASH_FRAGMENT = /* glsl */ `
in vec2 vUv;
in float vSeed;
in float vFade;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float needle = (1.0 - smoothstep(0.0, 1.0, abs(c.y))) * (1.0 - smoothstep(0.0, 1.0, abs(c.x)));
  float core = pow(max(needle, 0.0), 1.8);
  if (core * vFade < 0.01) discard;
  vec3 goldSpark = mix(vec3(1.0, 0.56, 0.14), vec3(1.0, 0.96, 0.84), core);
  vec3 col = mix(goldSpark, clashColor * 1.45, step(0.66, vSeed));
  outColor = vec4(col * 2.4 * core * vFade, clamp(core * vFade, 0.0, 1.0));
}`;
