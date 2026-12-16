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
  float streak = 0.65 + 0.35 * vnoise(vec2(vUv.x * 14.0 - slashTime * 16.0, vUv.y * 5.0));
  float blade = smoothstep(0.24, 0.90, vUv.y) * (1.0 - smoothstep(0.93, 1.0, vUv.y));
  float glint = smoothstep(0.72, 0.94, vUv.y);
  vec3 col = mix(slashInk, slashEdge * 1.65, glint * 0.85 + 0.15 * streak);
  float alpha = clamp(sweep * blade * streak * (1.15 - slashProgress * 0.55), 0.0, 1.0);
  if (alpha < 0.01) discard;
  outColor = vec4(col, alpha);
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
