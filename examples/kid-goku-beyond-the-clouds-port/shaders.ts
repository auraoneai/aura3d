/**
 * GLSL 300 es for Cumulus Dash custom materials: the sky dome (gradient, sun, lit cumulus, cirrus, hazy ridge
 * layers), the valley floor far below, running water, sky pearls, cumulus subsurface banks, pooled glow points and particles.
 * Built-ins used: `position`, `normal`, `uv`, `modelMatrix`, `modelViewMatrix`,
 * `projectionMatrix`, `modelViewProjectionMatrix`, `cameraPosition`.
 */
const NOISE = `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return s;
}`;

export const SKY_VERTEX = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SKY_FRAGMENT = /* glsl */ `
in vec3 vDir;
out vec4 outColor;
${NOISE}
vec3 ridge(vec3 col, float ang, float h, float base, float amp, float freq, float seed, vec3 tint) {
  float r = base + amp * fbm(vec2(ang * freq + seed, seed * 1.7));
  float m = smoothstep(r + 0.004, r - 0.006, h);
  return mix(col, tint, m);
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(skyHorizon, skyMid, smoothstep(0.0, 0.32, h));
  col = mix(col, skyTop, smoothstep(0.22, 0.85, h));
  float sd = max(dot(d, sunDir), 0.0);
  col += sunTint * (pow(sd, 5.0) * 0.22 + pow(sd, 40.0) * 0.45) + vec3(1.0, 0.95, 0.8) * smoothstep(0.9993, 0.9998, sd) * 2.5;
  if (h > -0.02) {
    vec2 uv = d.xz / (max(h, 0.0) + 0.16) * 1.7 + vec2(cloudPhase * 0.012, 0.0);
    float n = fbm(uv * 1.15);
    float n2 = fbm(uv * 1.15 + sunDir.xz * 0.16);
    float dens = smoothstep(0.5, 0.74, n);
    float lit = clamp(0.6 + (n - n2) * 5.0, 0.42, 1.15);
    vec3 cc = mix(cloudShade, cloudLight, lit);
    cc += sunTint * pow(sd, 4.0) * 0.25 * dens;
    float fade = smoothstep(0.0, 0.16, h);
    col = mix(col, cc, dens * fade * 0.96);
    vec2 cu = d.xz / (max(h, 0.0) + 0.4) * vec2(0.7, 3.2) + vec2(cloudPhase * 0.004, 3.0);
    float cirrus = smoothstep(0.56, 0.9, fbm(cu * 2.2));
    col = mix(col, vec3(1.0, 0.98, 0.95), cirrus * 0.3 * smoothstep(0.18, 0.55, h) * (1.0 - dens));
  }
  float ang = atan(d.z, d.x);
  col = ridge(col, ang, h, 0.012, 0.06, 2.2, 3.0, mix(hazeColor, skyHorizon, 0.35));
  col = ridge(col, ang, h, 0.004, 0.045, 3.1, 7.0, mix(hazeColor, vec3(0.42, 0.56, 0.62), 0.5));
  col = ridge(col, ang, h, -0.006, 0.032, 4.6, 11.0, mix(hazeColor, vec3(0.3, 0.46, 0.38), 0.65));
  col = mix(col, hazeColor, smoothstep(-0.02, -0.3, h));
  outColor = vec4(col, 1.0);
}`;

/**
 * GU47 WP-35 CD-05: the post-storm dome. Cobalt zenith over a rain-washed horizon, the sun disc on the look key's direction,
 * fair-weather cumulus, three cumulonimbus towers in the antisolar sky (five drier ones ring the rest of the horizon, phase 4) with dark rain bases, lit tops and a silver edge, moving
 * rain curtains under them, and a 40-42 deg primary rainbow (faint 50-53 deg secondary) centred on the antisolar point, drawn
 * over the towers and curtains. Same sphere, same draw.
 */
export const STORM_SKY_FRAGMENT = /* glsl */ `
in vec3 vDir;
out vec4 outColor;
${NOISE}
vec3 ridge(vec3 col, float ang, float h, float base, float amp, float freq, float seed, vec3 tint) {
  float r = base + amp * fbm(vec2(ang * freq + seed, seed * 1.7));
  float m = smoothstep(r + 0.004, r - 0.006, h);
  return mix(col, tint, m);
}
/* tower centres (radians from the antisolar azimuth), half-widths and top heights (sin elevation) */
const float TOWER_C[8] = float[8](-0.62, 0.06, 0.66, 1.45, 2.15, 2.85, -1.6, -2.4);
const float TOWER_W[8] = float[8](0.2, 0.3, 0.2, 0.17, 0.22, 0.16, 0.2, 0.18);
const float TOWER_TOP[8] = float[8](0.3, 0.42, 0.3, 0.24, 0.3, 0.2, 0.27, 0.22);
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
float stormHg(float c, float g) {
  float g2 = g * g;
  float denom = max(0.04, 1.0 + g2 - 2.0 * g * c);
  return (1.0 - g2) / (12.5663706 * denom * sqrt(denom));
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  /* Hillaire-inspired multi-scattering sky depth: ozone zenith contrast + Rayleigh/Mie horizon warmth */
  vec3 col = mix(skyHorizon, skyMid, smoothstep(0.0, 0.3, h));
  col = mix(col, skyTop, smoothstep(0.2, 0.8, h));
  float airmass = exp(-max(h, 0.0) * 5.2);
  float cosSun = clamp(dot(d, sunDir), -1.0, 1.0);
  float sd = max(cosSun, 0.0);
  float miePhase = mix(stormHg(cosSun, -0.26), stormHg(cosSun, 0.78), 0.72);
  vec3 rayleighOzone = mix(vec3(1.0), vec3(0.92, 0.96, 1.08), smoothstep(0.28, 0.88, h));
  col *= rayleighOzone;
  col += sunTint * (min(miePhase, 3.2) * 0.16 * (0.35 + 0.65 * airmass) + pow(sd, 6.0) * 0.22 + pow(sd, 48.0) * 0.42);
  col += vec3(1.0, 0.95, 0.82) * smoothstep(0.9993, 0.9998, sd) * 2.5;
  /* multi-layered soft volumetric cumulus with 2-tap Beer-Powder optical depth & dual-lobe HG silver lining */
  if (h > -0.02) {
    vec2 uv = d.xz / (max(h, 0.0) + 0.16) * 1.65 + vec2(cloudPhase * 0.012, 0.0);
    float n = fbm(uv * 1.12);
    float n2 = fbm(uv * 1.12 + sunDir.xz * 0.16);
    float n3 = fbm(uv * 1.12 + sunDir.xz * 0.34);
    float dens = smoothstep(0.48, 0.78, n);
    float optDepth = max(0.0, (n2 * 0.62 + n3 * 0.38 - 0.36) * 3.1);
    float beer = exp(-optDepth * 0.80) + 0.38 * exp(-optDepth * 0.26);
    float powder = 1.0 - 0.68 * exp(-optDepth * 2.1);
    float directLit = clamp(0.50 + (n - n2) * 4.5 + beer * powder * 0.46, 0.34, 1.25);
    vec3 cc = mix(cloudShade * 0.96, cloudLight, clamp(directLit, 0.0, 1.0));
    float silverEdge = (1.0 - dens * 0.55) * exp(-optDepth * 0.42) * min(miePhase, 2.8);
    cc += sunTint * (pow(sd, 4.0) * 0.24 + silverEdge * 0.26) * dens;
    col = mix(col, cc, dens * smoothstep(0.0, 0.15, h) * 0.88);
    /* second elevated soft cumulus layer drifting slowly overhead for true atmospheric parallax */
    vec2 uvHi = d.xz / (max(h, 0.0) + 0.32) * 1.35 + vec2(-cloudPhase * 0.007, cloudPhase * 0.005 + 4.2);
    float nh = fbm(uvHi * 1.35);
    float nh2 = fbm(uvHi * 1.35 + sunDir.xz * 0.14);
    float hiDens = smoothstep(0.52, 0.82, nh) * smoothstep(0.06, 0.28, h) * (1.0 - dens * 0.55);
    vec3 hiCol = mix(mix(cloudShade, cloudLight, 0.55), vec3(1.0, 0.99, 0.97), clamp(0.58 + (nh - nh2) * 3.8, 0.0, 1.0));
    hiCol += sunTint * pow(sd, 3.0) * 0.18;
    col = mix(col, hiCol, hiDens * 0.68);
    /* crepuscular light shafts piercing through cloud gaps near the solar azimuth */
    vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir + vec3(1e-5, 0.0, 0.0)));
    vec3 sunUp = cross(sunDir, sunRight);
    float rayAng = atan(dot(d, sunUp), dot(d, sunRight));
    float shaftNoise = fbm(vec2(rayAng * 4.5 + cloudPhase * 0.015, sd * 3.2));
    float shaftMask = smoothstep(0.44, 0.82, shaftNoise) * pow(sd, 3.2) * smoothstep(-0.02, 0.22, h) * (1.0 - smoothstep(0.42, 0.78, h));
    col += sunTint * shaftMask * (1.0 - dens * 0.65) * 0.26;
  }
  /* antisolar frame: signed azimuth from the antisolar direction */
  vec3 anti = -sunDir;
  vec2 ah = normalize(anti.xz + vec2(1e-5, 0.0));
  vec2 dh = d.xz / max(length(d.xz), 1e-4);
  float rel = atan(dh.x * ah.y - dh.y * ah.x, dot(dh, ah));
  float dark = 0.0;
  /* GU47 phase 4: towers 0-2 stand in the antisolar sky over the rainbow (with rain curtains); towers 3-7 ring the rest of the
     horizon (the title and side views face away from the antisolar point), lower and drier, so every view shows the
     cumulus-tower skyline the game is named for */
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float c = TOWER_C[i];
    float w = TOWER_W[i];
    float top = TOWER_TOP[i];
    float bottom = 0.05;
    float x = (rel - c) / w;
    float y = clamp((h - bottom) / (top - bottom), 0.0, 1.2);
    float n = fbm(vec2(rel * 9.0 + fi * 5.3, h * 14.0 + cloudPhase * 0.02));
    float nFine = fbm(vec2(rel * 19.0 - fi * 3.1, h * 26.0 + cloudPhase * 0.03));
    float prof = mix(0.55, 1.0, smoothstep(0.0, 0.35, y)) + smoothstep(0.76, 0.95, y) * 0.55;
    float shape = prof * (0.74 + 0.42 * n + 0.12 * nFine) - abs(x);
    float cap = top * (0.91 + 0.17 * n) - h;
    float m = smoothstep(0.0, 0.08, shape) * smoothstep(0.0, 0.025, cap) * smoothstep(bottom - 0.04, bottom, h) * towerStrength;
    /* volumetric multi-scatter height lighting: deep slate base -> sculpted mid-billows -> sun-warmed crown */
    float towerTau = clamp((1.0 - y) * 1.65 + (1.0 - n) * 0.65, 0.0, 2.6);
    float towerBeer = exp(-towerTau * 0.72) + 0.28 * exp(-towerTau * 0.24);
    float crownLit = clamp(smoothstep(0.02, 0.74, y) * (0.68 + 0.32 * n) * (0.62 + 0.45 * towerBeer), 0.0, 1.0);
    vec3 body = mix(cloudShade * 0.84 + vec3(0.06, 0.05, 0.04), cloudLight, crownLit);
    body += sunTint * smoothstep(0.55, 1.0, y) * (0.14 + 0.12 * nFine);
    float edge = (smoothstep(0.0, 0.05, shape) - smoothstep(0.05, 0.16, shape)) * smoothstep(0.0, 0.025, cap) + (smoothstep(0.0, 0.012, cap) - smoothstep(0.012, 0.04, cap)) * step(0.0, shape);
    float silverBoost = (0.75 + 0.65 * pow(sd, 2.0)) * (1.0 - exp(-towerTau * 2.2));
    body += mix(vec3(1.0, 0.96, 0.9), sunTint, 0.45) * clamp(edge, 0.0, 1.0) * 0.82 * silverBoost * smoothstep(0.12, 0.65, y + 0.3);
    col = mix(col, body, m);
    if (i < 3) dark = max(dark, m * (1.0 - smoothstep(0.2, 0.7, y)));
    /* rain curtain under the tower, streaks falling over time */
    float r = fbm(vec2(rel * 46.0 + h * 6.0 + cloudPhase * 0.04, h * 2.4 - cloudPhase * 0.18 + fi * 3.0));
    float curtain = (1.0 - smoothstep(0.45, 0.95, abs(x))) * smoothstep(bottom + 0.03, bottom - 0.01, h) * smoothstep(-0.05, 0.0, h) * rainStrength * (i < 3 ? 1.0 : 0.0);
    float streak = curtain * (0.45 + 0.55 * smoothstep(0.4, 0.75, r));
    col = mix(col, mix(cloudShade * 0.86, skyHorizon * 0.94, 0.5), streak * 0.36);
    dark = max(dark, curtain);
  }
  /* rainbow: primary 40-42 deg (violet inside, red outside), secondary 50-53 deg reversed and fainter */
  float theta = degrees(acos(clamp(dot(d, anti), -1.0, 1.0)));
  float vis = smoothstep(-0.01, 0.03, h) * (0.45 + 0.55 * dark) * rainbowStrength;
  float t = (theta - 40.0) / 2.0;
  float band = smoothstep(-0.2, 0.15, t) * (1.0 - smoothstep(0.85, 1.2, t));
  col += hue(0.78 * (1.0 - clamp(t, 0.0, 1.0))) * band * vis * 0.42;
  col += vec3(0.05, 0.055, 0.06) * smoothstep(40.0, 28.0, theta) * vis;
  float t2 = (theta - 50.0) / 3.0;
  float band2 = smoothstep(-0.2, 0.15, t2) * (1.0 - smoothstep(0.85, 1.2, t2));
  col += hue(0.78 * clamp(t2, 0.0, 1.0)) * band2 * vis * 0.14;
  float ang = atan(d.z, d.x);
  col = ridge(col, ang, h, 0.012, 0.06, 2.2, 3.0, mix(hazeColor, skyHorizon, 0.35));
  col = ridge(col, ang, h, 0.004, 0.045, 3.1, 7.0, mix(hazeColor, vec3(0.42, 0.5, 0.6), 0.5));
  col = ridge(col, ang, h, -0.006, 0.032, 4.6, 11.0, mix(hazeColor, vec3(0.36, 0.3, 0.24), 0.6));
  col = mix(col, hazeColor, smoothstep(-0.02, -0.3, h));
  outColor = vec4(col, 1.0);
}`;

/** GU47 WP-35 CD-12: rain puddle on the track: mirrors the washed sky (fresnel), a sun glint and slow ripples; soft rim. */
export const PUDDLE_VERTEX = /* glsl */ `
out vec3 vW;
out vec2 vUv;
void main() {
  vUv = uv;
  vW = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const PUDDLE_FRAGMENT = /* glsl */ `
in vec3 vW;
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  float edgeNoise = (vn(vUv * 9.0) - 0.5) * 0.18 + (vn(vUv * 21.0 + 3.1) - 0.5) * 0.07;
  float edge = smoothstep(1.0, 0.68, r + edgeNoise);
  float dampRim = smoothstep(1.04, 0.86, r + edgeNoise) * (1.0 - smoothstep(0.84, 0.62, r + edgeNoise));
  vec3 v = normalize(cameraPosition - vW);
  vec2 rip1 = vec2(vn(vW.xz * 3.1 + tClock * 0.6), vn(vW.zx * 2.7 - tClock * 0.5)) - 0.5;
  vec2 rip2 = vec2(vn(vW.xz * 7.4 - tClock * 0.9), vn(vW.zx * 6.8 + tClock * 0.75)) - 0.5;
  vec2 rip = rip1 * 0.72 + rip2 * 0.28;
  vec3 n = normalize(vec3(rip.x * 0.075, 1.0, rip.y * 0.075));
  vec3 rf = reflect(-v, n);
  float fres = 0.28 + 0.72 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.0);
  float cloudMirror = smoothstep(0.54, 0.78, fbm(rf.xz / (max(rf.y, 0.0) + 0.22) * 1.4 + vec2(tClock * 0.01, 0.0)));
  vec3 sky = mix(skyHorizon, skyTop, smoothstep(0.0, 0.62, rf.y));
  sky = mix(sky, mix(skyHorizon, vec3(0.96, 0.97, 1.0), 0.7), cloudMirror * 0.55);
  vec3 col = sky * 0.92 + vec3(1.0, 0.92, 0.78) * pow(max(dot(rf, sunDir), 0.0), 210.0) * 2.6;
  col = mix(col, vec3(0.24, 0.17, 0.12), dampRim * 0.42);
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  col = mix(col, hazeColor, smoothstep(96.0, 380.0, dist) * clamp(1.0 - exp(-pow(dFog * fogDensity, 2.0)), 0.0, 1.0));
  outColor = vec4(col, max(edge * mix(0.48, 0.93, fres), dampRim * 0.32));
}`;

export const VALLEY_VERTEX = /* glsl */ `
out vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const VALLEY_FRAGMENT = /* glsl */ `
in vec3 vW;
out vec4 outColor;
${NOISE}
void main() {
  vec2 p = vW.xz * 0.012;
  float n = fbm(p);
  float m = fbm(p * 3.1 + 7.0);
  float ridgeNoise = fbm(p * 1.75 - 4.2);
  vec3 deepPine = vec3(0.11, 0.25, 0.13);
  vec3 sunlitMeadow = vec3(0.35, 0.5, 0.22);
  vec3 sandstoneTalus = vec3(0.48, 0.37, 0.25);
  vec3 canopy = mix(deepPine, sunlitMeadow, smoothstep(0.28, 0.76, n));
  canopy = mix(canopy, sandstoneTalus, smoothstep(0.62, 0.84, m) * 0.45);
  /* winding valley river glinting through the alpine basin */
  float riverMeander = abs(fract(p.x * 0.32 + sin(p.y * 1.4) * 0.22 + ridgeNoise * 0.18) - 0.5);
  float riverMask = smoothstep(0.022, 0.006, riverMeander);
  canopy = mix(canopy, mix(vec3(0.24, 0.48, 0.62), hazeColor * 1.08, 0.45), riverMask * 0.78);
  /* drifting valley mist ribbons + analytical Beer cloud shadows */
  float mist = smoothstep(0.56, 0.82, fbm(p * 0.85 + vec2(cloudPhase * 0.014, -cloudPhase * 0.006)));
  float cloudField = smoothstep(0.48, 0.76, fbm(p * 0.45 + vec2(cloudPhase * 0.01, 0.0)));
  float beerShadow = exp(-cloudField * 0.58);
  canopy *= mix(0.64, 1.0, beerShadow);
  canopy = mix(canopy, mix(hazeColor, vec3(0.94, 0.96, 1.0), 0.38), mist * 0.4);
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  float f = smoothstep(96.0, 380.0, dist) * (1.0 - exp(-pow(dFog * fogDensity, 2.0)));
  outColor = vec4(mix(canopy, hazeColor, clamp(f, 0.0, 1.0)), 1.0);
}`;

export const WATER_VERTEX = /* glsl */ `
out vec3 vW;
out vec2 vUv;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const WATER_FRAGMENT = /* glsl */ `
in vec3 vW;
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  vec2 p = vW.xz * 0.35;
  float t = tClock;
  float r1 = vn(p * 1.6 + vec2(0.0, t * 0.9));
  float r2 = vn(p * 3.4 - vec2(t * 0.4, t * 1.3));
  float ripple = r1 * 0.6 + r2 * 0.4;
  vec3 deep = vec3(0.1, 0.42, 0.55), shallow = vec3(0.45, 0.82, 0.86);
  vec3 col = mix(deep, shallow, smoothstep(0.25, 0.8, ripple));
  float glint = smoothstep(0.78, 0.9, r2) * 0.8;
  col += vec3(1.0, 0.97, 0.88) * glint;
  float edge = smoothstep(0.0, 0.07, vUv.x) * smoothstep(1.0, 0.93, vUv.x);
  float foam = (1.0 - edge) * 0.8 + smoothstep(0.72, 0.9, r1) * 0.18;
  col = mix(col, vec3(0.95, 0.99, 1.0), clamp(foam, 0.0, 1.0));
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  float f = smoothstep(96.0, 380.0, dist) * (1.0 - exp(-pow(dFog * fogDensity, 2.0)));
  col = mix(col, hazeColor, clamp(f, 0.0, 1.0));
  outColor = vec4(col, 0.9 * smoothstep(0.0, 0.03, vUv.x) * smoothstep(1.0, 0.97, vUv.x));
}`;

/**
 * GU47 WP-35 CD-16: the waterfall ribbon. Streaks scroll down `uv.y` (metres) at fall speed, white where the water thins
 * over the lip, cool slate-blue in the body, edges and the tail fade so it dissolves into the cloud sea. `tClock` is
 * slowed by world.ts on reduced motion.
 */
export const WATERFALL_VERTEX = /* glsl */ `
out vec3 vW;
out vec2 vUv;
void main() {
  vUv = uv;
  vW = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const WATERFALL_FRAGMENT = /* glsl */ `
in vec3 vW;
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  float y = vUv.y;
  float streak = vn(vec2(vUv.x * 14.0, y * 0.35 - tClock * 2.6));
  float fine = vn(vec2(vUv.x * 38.0 + 3.0, y * 0.9 - tClock * 4.1));
  float foam = clamp(smoothstep(0.45, 0.85, streak) * 0.7 + smoothstep(0.6, 0.95, fine) * 0.5, 0.0, 1.0);
  vec3 body = mix(vec3(0.46, 0.6, 0.72), vec3(0.93, 0.96, 0.99), foam);
  float across = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
  float tail = 1.0 - smoothstep(fallLength * 0.72, fallLength, y);
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  vec3 col = mix(body, hazeColor, smoothstep(96.0, 380.0, dist) * clamp(1.0 - exp(-pow(dFog * fogDensity, 2.0)), 0.0, 1.0));
  outColor = vec4(col, across * tail * mix(0.55, 0.9, foam));
}`;

export const BALL_VERTEX = /* glsl */ `
out vec3 vL;
out vec3 vN;
out vec3 vV;
void main() {
  vL = normalize(position);
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const BALL_FRAGMENT = /* glsl */ `
in vec3 vL;
in vec3 vN;
in vec3 vV;
out vec4 outColor;
float starAt(vec3 l, vec3 axis, float R) {
  vec3 b1 = normalize(cross(axis, vec3(0.0, 1.0, 0.001)));
  vec3 b2 = cross(axis, b1);
  float r = acos(clamp(dot(l, axis), -1.0, 1.0));
  float a = atan(dot(l, b2), dot(l, b1));
  float k = 0.5 + 0.5 * cos(5.0 * a);
  float rad = R * (0.38 + 0.62 * pow(k, 0.7));
  return smoothstep(rad, rad - 0.035, r);
}
void main() {
  vec3 n = normalize(vN);
  float fres = pow(1.0 - clamp(dot(n, normalize(vV)), 0.0, 1.0), 2.4);
  float lam = 0.55 + 0.45 * max(dot(n, normalize(vec3(0.4, 0.8, 0.5))), 0.0);
  vec3 base = mix(vec3(1.0, 0.45, 0.06), vec3(1.0, 0.72, 0.2), smoothstep(-0.8, 0.9, vL.y));
  float stars = 0.0;
  for (int i = 0; i < 7; i++) {
    if (float(i) >= ballStars) break;
    float fi = float(i);
    vec3 axis;
    if (i == 0) axis = vec3(0.0, 0.0, 1.0);
    else {
      float a = 6.2831853 * (fi - 1.0) / max(ballStars - 1.0, 1.0) + 0.4;
      axis = normalize(vec3(cos(a) * 0.62, sin(a) * 0.62, 0.78));
    }
    if (ballStars < 1.5) axis = vec3(0.0, 0.0, 1.0);
    stars = max(stars, starAt(vL, axis, 0.25));
    if (ballStars > 4.5) stars = max(stars, starAt(vL, -axis, 0.25));
  }
  vec3 col = base * lam;
  col = mix(col, vec3(0.78, 0.07, 0.06), stars);
  /* thin-film soap-bubble spectral iridescence along the grazing Fresnel rim */
  float ndv = clamp(dot(n, normalize(vV)), 0.0, 1.0);
  vec3 irid = 0.5 + 0.5 * cos(6.2831853 * (1.65 * ndv + vL.y * 0.45 + vec3(0.0, 0.33, 0.67)));
  col += mix(vec3(1.0, 0.82, 0.5), irid * 1.25, 0.68) * fres * 1.05;
  col += vec3(1.0, 0.95, 0.8) * pow(max(dot(reflect(-normalize(vV), n), normalize(vec3(0.4, 0.8, 0.5))), 0.0), 40.0) * 0.8;
  col *= ballGlow;
  /* emissive amber core and a fresnel halo that only the brightened rows (ballGlow > 1) add */
  float boost = max(ballGlow - 1.0, 0.0);
  col += vec3(1.0, 0.7, 0.28) * boost * (0.35 + 0.65 * pow(1.0 - fres, 3.0)) * (1.0 - stars) + vec3(1.0, 0.85, 0.55) * fres * boost * 0.8;
  outColor = vec4(col, 1.0);
}`;

/** Pooled glow points: orbs, sparkles and impact stars share one shader (colour, size and alpha per point). */
export const GLOW_VERTEX = /* glsl */ `
attribute vec3 tone;
attribute float aSize;
attribute float aAlpha;
out vec3 vTone;
out float vAlpha;
void main() {
  vTone = tone;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(pointCap, aSize * pixelRatio * pointScale / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

export const GLOW_FRAGMENT = /* glsl */ `
in vec3 vTone;
in float vAlpha;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = length(c);
  float core = smoothstep(0.34, 0.0, d);
  float halo = pow(max(0.0, 1.0 - d), 2.2);
  float spike = max(smoothstep(0.1, 0.0, abs(c.x)) * smoothstep(1.0, 0.1, abs(c.y)), smoothstep(0.1, 0.0, abs(c.y)) * smoothstep(1.0, 0.1, abs(c.x))) * sparkle;
  float a = (core * 0.9 + halo * 0.55 + spike * 0.55) * vAlpha;
  if (a < 0.004) discard;
  outColor = vec4(mix(vTone, vec3(1.0), core * 0.55), a);
}`;

/** Soft puffs (dust, smoke, spray): alpha-blended discs with a lumpy edge. */
export const PUFF_FRAGMENT = /* glsl */ `
in vec3 vTone;
in float vAlpha;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = length(c);
  float lump = 0.82 + 0.18 * sin(atan(c.y, c.x) * 5.0 + vTone.r * 13.0);
  float a = smoothstep(lump, lump * 0.35, d) * vAlpha;
  if (a < 0.004) discard;
  outColor = vec4(vTone, a);
}`;

/**
 * A3/W6: the glow / puff sprites as screen-aligned quads, drawn only on a requested WebGPU backend (`?backend=webgpu|auto`;
 * WebGPU has no `gl_PointSize`). Each point's four corners share its position; the quad spans the point sprite's pixel size
 * and `vCorner` carries `gl_PointCoord * 2 - 1` (y down), so the fragments below evaluate GLOW_FRAGMENT / PUFF_FRAGMENT on
 * the same coordinates. This GLSL half draws the quads if the request falls back to WebGL2; the default points program
 * above is unchanged.
 */
export const SPRITE_QUAD_VERTEX = /* glsl */ `
attribute vec3 tone;
attribute float aSize;
attribute float aAlpha;
out vec3 vTone;
out float vAlpha;
out vec2 vCorner;
void main() {
  vTone = tone;
  vAlpha = aAlpha;
  vec2 quad = uv * 2.0 - 1.0;
  vCorner = vec2(quad.x, -quad.y);
  vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
  float size = min(pointCap, aSize * pixelRatio * pointScale / max(1.0, -mv.z));
  vec4 clip = projectionMatrix * mv;
  clip.xy += quad * size / max(u_resolution, vec2(1.0)) * clip.w;
  gl_Position = clip;
}`;

export const GLOW_QUAD_FRAGMENT = GLOW_FRAGMENT.replace("vec2 c = gl_PointCoord * 2.0 - 1.0;", "vec2 c = vCorner;").replace("in float vAlpha;", "in float vAlpha;\nin vec2 vCorner;");
export const PUFF_QUAD_FRAGMENT = PUFF_FRAGMENT.replace("vec2 c = gl_PointCoord * 2.0 - 1.0;", "vec2 c = vCorner;").replace("in float vAlpha;", "in float vAlpha;\nin vec2 vCorner;");

/** Painterly lit scenery: vertex tone x optional tiled map, half-Lambert sun, hemisphere fill, rim and aerial fog. */
export const SCENERY_VERTEX = /* glsl */ `
attribute vec3 tone;
out vec3 vTone;
out vec3 vN;
out vec3 vW;
out vec2 vUv;
void main() {
  vTone = tone;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SCENERY_FRAGMENT = /* glsl */ `
in vec3 vTone;
in vec3 vN;
in vec3 vW;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 albedo = vTone;
  if (mapMix > 0.001) albedo *= mix(vec3(1.0), texture(surfaceMap, vUv * mapScale).rgb * 1.9, mapMix);
  float ndl = dot(n, sunDirW);
  float wrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  float lit = 0.62 * wrap * wrap + 0.38 * max(ndl, 0.0);
  vec3 hemi = mix(groundFill, skyFill, n.y * 0.5 + 0.5);
  vec3 col = albedo * (sunColor * lit * sunStrength + hemi);
  vec3 vdir = normalize(cameraPosition - vW);
  float rim = pow(1.0 - clamp(dot(n, vdir), 0.0, 1.0), 2.6);
  col += rimColor * rim * rimStrength * (0.4 + 0.6 * max(n.y, 0.0));
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  float f = smoothstep(96.0, 380.0, dist) * (1.0 - exp(-pow(dFog * fogDensity, 2.0)));
  col = mix(col, hazeColor, clamp(f, 0.0, 1.0));
  outColor = vec4(col, opacity);
}`;

/** GU47 WP-35 CD-02: the scenery program on rows that receive the look key's sun shadow (`receiveShadow`, `a3d_shadow`). */
export const SCENERY_SHADOWED_FRAGMENT = /* glsl */ `
#include <a3d_shadow>
#include <a3d_ibl>
in vec3 vTone;
in vec3 vN;
in vec3 vW;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 albedo = vTone;
  vec3 surfaceTex = texture(surfaceMap, vUv * mapScale).rgb;
  if (mapMix > 0.001) albedo *= mix(vec3(1.0), surfaceTex * 1.9, mapMix);
  /* 6.0 uplift: derivative bump from the tiled map's luminance (height in metres = luma x bumpScale), so grass tufts,
     rock strata and mesa bands answer the low sun and the cascaded shadow with relief (Mikkelsen surface gradient). */
  float bumpH = dot(surfaceTex, vec3(0.3333)) * bumpScale * step(0.001, mapMix);
  vec3 dpx = dFdx(vW), dpy = dFdy(vW);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 surfGrad = sign(det) * (dFdx(bumpH) * r1 + dFdy(bumpH) * r2);
  n = normalize(abs(det) * n - surfGrad + n * 1e-6);
  float ndl = dot(n, sunDirW);
  float wrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  float lit = 0.62 * wrap * wrap + 0.38 * max(ndl, 0.0);
  float sunVis = a3dSunShadow(vW, n, sunDirW);
  lit *= mix(shadowFloor, 1.0, sunVis);
  vec3 hemi = mix(groundFill, skyFill, n.y * 0.5 + 0.5);
  /* GU47 phase 4: the storm sky's image-based light (spruit_sunrise) as diffuse fill and a Fresnel sky sheen, plus crisp
     cel-rimmed backlit cliff/foliage separation so rock, bark and moss answer the sky with depth */
  float celStep = smoothstep(0.18, 0.52, lit);
  float shapedLit = mix(lit, 0.24 + 0.76 * celStep, 0.26);
  vec3 col = albedo * (sunColor * shapedLit * sunStrength + hemi + a3dEnvDiffuse(n) * iblDiffuse);
  vec3 vdir = normalize(cameraPosition - vW);
  float ndv = clamp(dot(n, vdir), 0.0, 1.0);
  float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  col += a3dEnvSpecular(reflect(-vdir, n), iblRoughness) * fres * iblSpec * mix(0.5, 1.0, sunVis);
  float rim = pow(1.0 - ndv, 2.5);
  float sunBack = 0.65 + 0.65 * clamp(dot(-vdir, sunDirW), 0.0, 1.0);
  col += rimColor * rim * rimStrength * (0.42 + 0.58 * max(n.y, 0.0)) * sunBack;
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  float f = smoothstep(96.0, 380.0, dist) * (1.0 - exp(-pow(dFog * fogDensity, 2.0)));
  col = mix(col, hazeColor, clamp(f, 0.0, 1.0));
  outColor = vec4(col, opacity);
}`;

/** Anisotropic Henyey-Greenstein + Beer-powder subsurface-scattering cumulus banks with gentle vertex billow. */
export const CLOUD_SSS_VERTEX = /* glsl */ `
attribute vec3 tone;
out vec3 vTone;
out vec3 vN;
out vec3 vW;
out vec2 vUv;
${NOISE}
void main() {
  vTone = tone;
  vUv = uv;
  vec4 w0 = modelMatrix * vec4(position, 1.0);
  float billow = (vn(w0.xz * 0.045 + vec2(cloudPhase * 0.14, cloudPhase * 0.08)) - 0.5) * billowAmp;
  vec3 p = position + normal * billow;
  vN = normalize(mat3(modelMatrix) * normal);
  vW = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const CLOUD_SSS_FRAGMENT = /* glsl */ `
in vec3 vTone;
in vec3 vN;
in vec3 vW;
in vec2 vUv;
out vec4 outColor;
${NOISE}
void main() {
  vec3 n0 = normalize(vN);
  if (!gl_FrontFacing) n0 = -n0;
  float fluff = fbm(vW.xz * 0.065 + vUv * 1.4 + vec2(cloudPhase * 0.04, -cloudPhase * 0.02));
  vec3 n = normalize(n0 + vec3((fluff - 0.5) * 0.28, (fluff - 0.45) * 0.16, (0.5 - fluff) * 0.24));
  vec3 vdir = normalize(cameraPosition - vW);
  float ndv = clamp(dot(n, vdir), 0.0, 1.0);
  float ndl = dot(n, sunDirW);
  float wrap = clamp(ndl * 0.58 + 0.42, 0.0, 1.0);
  /* Dual-lobe Henyey-Greenstein + multi-scattering Beer-Powder silver lining */
  float optDepth = mix(0.32, 2.15, ndv) * (0.72 + 0.42 * fluff);
  float beerMs = exp(-optDepth * 0.78) + 0.42 * exp(-optDepth * 0.28);
  float powder = 1.0 - 0.82 * exp(-optDepth * 2.35);
  float cosTheta = clamp(dot(-vdir, sunDirW), -1.0, 1.0);
  float gF = 0.76;
  float gB = -0.26;
  float hgF = (1.0 - gF * gF) / (12.5663706 * pow(max(0.04, 1.0 + gF * gF - 2.0 * gF * cosTheta), 1.5));
  float hgB = (1.0 - gB * gB) / (12.5663706 * pow(max(0.04, 1.0 + gB * gB - 2.0 * gB * cosTheta), 1.5));
  float dualPhase = mix(hgB, hgF, 0.72);
  float forwardScatter = min(dualPhase * 1.4, 2.6) * (0.28 + 0.72 * pow(1.0 - ndv, 1.65));
  float trough = smoothstep(-0.65, 0.38, n.y) * (0.82 + 0.18 * fluff);
  float lit = clamp(wrap * 0.62 + trough * 0.34 + beerMs * 0.22, 0.0, 1.0);
  vec3 deepShade = cloudShade * 0.86 + vec3(0.07, 0.06, 0.05);
  vec3 baseShade = mix(deepShade, cloudLight, lit);
  vec3 col = baseShade * mix(vec3(1.0, 0.98, 0.95), vTone, 0.45) + vec3(1.0, 0.91, 0.8) * 0.22;
  float silverLining = beerMs * powder * forwardScatter;
  col += sunColor * (max(ndl, 0.0) * 0.38 + silverLining * 0.68);
  col += mix(rimColor, sunColor, pow(max(cosTheta, 0.0), 3.0) * 0.55) * pow(1.0 - ndv, 2.3) * 0.44 * (0.35 + 0.65 * max(n.y, 0.0));
  float dist = length(vW - cameraPosition);
  float dFog = max(0.0, dist - 96.0);
  float f = smoothstep(96.0, 380.0, dist) * (1.0 - exp(-pow(dFog * fogDensity, 2.0)));
  col = mix(col, hazeColor, clamp(f, 0.0, 1.0));
  outColor = vec4(col, 1.0);
}`;

/** Flat warning decal on the track: pulsing edge glow with hazard stripes. */
export const WARN_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const WARN_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float shape = warnRound > 0.5 ? 1.0 - length(c) : 1.0 - max(abs(c.x), abs(c.y));
  float edge = smoothstep(0.0, 0.18, shape);
  float rim = smoothstep(0.38, 0.0, shape);
  float stripes = 0.5 + 0.5 * sin((vUv.x + vUv.y) * 38.0 - tClock * 5.0);
  float pulse = 0.78 + 0.22 * sin(tClock * 9.0);
  vec3 base = mix(vec3(0.95, 0.2, 0.12), vec3(1.0, 0.82, 0.25), warnGold);
  vec3 col = base * (0.55 + 0.45 * stripes) + vec3(1.0, 0.9, 0.7) * rim * 0.5;
  float a = warnAlpha * edge * (0.45 + 0.4 * rim) * pulse;
  if (a < 0.004) discard;
  outColor = vec4(col, a);
}`;

/** Soft contact shadow under bodies that the custom-lit ground cannot receive from the sun. */
export const SHADOW_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float a = smoothstep(1.0, 0.1, length(c)) * shadowAlpha;
  if (a < 0.004) discard;
  outColor = vec4(0.05, 0.08, 0.04, a);
}`;

/** 6.4.2 Iridescent thin-film soap-bubble sky pickup shell (Newton interference rainbow + sparkling catchlights). */
export const SOAP_BUBBLE_VERTEX = /* glsl */ `
out vec3 vLocal;
out vec3 vN;
out vec3 vV;
void main() {
  vLocal = normalize(position);
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SOAP_BUBBLE_FRAGMENT = /* glsl */ `
in vec3 vLocal;
in vec3 vN;
in vec3 vV;
out vec4 outColor;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.2);
  // Thin-film soap-bubble interference with slow gravity swirl
  float swirl = sin(vLocal.y * 5.2 + uTime * 1.4 + vLocal.x * 3.1) * 0.35 + cos(vLocal.z * 4.4 - uTime * 1.1) * 0.25;
  float film = 1.85 * ndv + swirl + 0.35;
  vec3 rainbow = 0.52 + 0.48 * cos(6.2831853 * (film + vec3(0.0, 0.33, 0.67)));
  vec3 L = normalize(vec3(0.42, 0.82, 0.40));
  vec3 H = normalize(L + V);
  float specPrimary = pow(max(dot(N, H), 0.0), 96.0) * 1.85;
  float specSecondary = pow(max(dot(N, normalize(vec3(-0.5, 0.5, -0.7) + V)), 0.0), 36.0) * 0.55;
  vec3 warmCore = vec3(1.0, 0.76, 0.36) * 0.35;
  vec3 col = mix(warmCore, rainbow * 1.35, 0.42 + 0.58 * fres) + vec3(1.0, 0.99, 0.95) * (specPrimary + specSecondary);
  float alpha = clamp(0.24 + fres * 0.68 + specPrimary * 0.45, 0.18, 0.92);
  outColor = vec4(col, alpha);
}`;

/** 6.4.2 Branching storm-gate lightning arcs snapping across sanctuary gates & storm fronts. */
export const STORM_LIGHTNING_VERTEX = /* glsl */ `
out vec2 vBoltUv;
out float vBoltSeed;
void main() {
  vBoltUv = uv;
  vBoltSeed = normal.z;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const STORM_LIGHTNING_FRAGMENT = /* glsl */ `
in vec2 vBoltUv;
in float vBoltSeed;
out vec4 outColor;
${NOISE}
float boltGlow(vec2 p, float center, float width) {
  float d = abs(p.x - center);
  return exp(-d * d / max(width * width, 1e-5));
}
void main() {
  float t = boltClock;
  // Intermittent crackling burst envelope per gate
  float cycle = fract(t * 0.42 + vBoltSeed * 3.7);
  float burstA = exp(-pow((cycle - 0.14) * 18.0, 2.0));
  float burstB = exp(-pow((cycle - 0.23) * 24.0, 2.0)) * 0.85;
  float burstC = exp(-pow((cycle - 0.68) * 16.0, 2.0)) * 0.65;
  float flash = max(burstA, max(burstB, burstC)) * boltStrength;
  if (flash < 0.03) discard;

  float stepT = floor(t * 18.0 + vBoltSeed * 19.0);
  float y = vBoltUv.y;
  // Jagged main trunk curving between the storm gate pillars
  float zig1 = (vn(vec2(y * 7.5 + stepT * 1.7, vBoltSeed * 11.0)) - 0.5) * 0.34;
  float zig2 = (vn(vec2(y * 19.0 - stepT * 2.3, vBoltSeed * 23.0)) - 0.5) * 0.14;
  float trunkX = 0.5 + (zig1 + zig2) * sin(y * 3.14159265);
  float core = boltGlow(vBoltUv, trunkX, 0.018) * 1.65;
  float halo = boltGlow(vBoltUv, trunkX, 0.085) * 0.72;

  // Two secondary forked branches splitting off the main plasma trunk
  float fork1Y = clamp((y - 0.28) / 0.44, 0.0, 1.0);
  float fork1Mask = step(0.28, y) * (1.0 - smoothstep(0.62, 0.78, y));
  float fork1X = trunkX + fork1Y * 0.30 + (vn(vec2(y * 16.0 + stepT, 4.1)) - 0.5) * 0.10;
  float b1 = boltGlow(vBoltUv, fork1X, 0.014) * fork1Mask * 0.95 + boltGlow(vBoltUv, fork1X, 0.055) * fork1Mask * 0.38;

  float fork2Y = clamp((y - 0.48) / 0.42, 0.0, 1.0);
  float fork2Mask = step(0.48, y) * (1.0 - smoothstep(0.76, 0.92, y));
  float fork2X = trunkX - fork2Y * 0.28 + (vn(vec2(y * 18.0 - stepT, 9.7)) - 0.5) * 0.10;
  float b2 = boltGlow(vBoltUv, fork2X, 0.013) * fork2Mask * 0.85 + boltGlow(vBoltUv, fork2X, 0.050) * fork2Mask * 0.34;

  float endFade = smoothstep(0.0, 0.08, y) * smoothstep(1.0, 0.92, y);
  float energy = (core + halo + b1 + b2) * endFade * flash;
  if (energy < 0.02) discard;
  vec3 col = mix(vec3(0.36, 0.68, 1.25), vec3(0.95, 0.99, 1.35), clamp((core + b1 * 0.7 + b2 * 0.7) * 0.85, 0.0, 1.0));
  outColor = vec4(col * (1.1 + energy * 0.65), clamp(energy, 0.0, 1.0));
}`;

/** 6.4.2 Soaring sky bird flock circling high above Cumulus Dash's sunlit valley & cloud track. */
export const CUMULUS_FLOCK_VERTEX = /* glsl */ `
out vec2 vFlockUv;
out float vFlockLight;
void main() {
  float seed = normal.z;
  float t = flockClock;
  float ph = seed * 6.2831853;
  float rX = 12.0 + fract(seed * 7.31) * 24.0;
  float rZ = 16.0 + fract(seed * 5.17) * 28.0;
  float a = t * (0.30 + fract(seed * 3.89) * 0.20) + ph;
  vec3 center = position + vec3(
    cos(a) * rX,
    sin(a * 1.6 + ph) * 2.8,
    sin(a) * rZ
  );
  vec2 vel = vec2(-sin(a) * rX, cos(a) * rZ);
  float yaw = atan(vel.x, vel.y + 1e-4);

  float glide = smoothstep(-0.15, 0.45, sin(t * 0.7 + ph * 2.0));
  float flap = sin(t * (6.8 + fract(seed * 9.7) * 2.6) + ph * 3.0) * (0.32 + 0.54 * glide);
  float span = abs(normal.x);
  float side = normal.x >= 0.0 ? 1.0 : -1.0;
  vec3 localW = vec3(side * span * cos(flap * 0.52), sin(flap) * span * 0.85, normal.y);

  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 rotW = vec3(localW.x * cy + localW.z * sy, localW.y, -localW.x * sy + localW.z * cy);

  vFlockUv = uv;
  vFlockLight = 0.84 + 0.16 * sin(flap);
  gl_Position = modelViewProjectionMatrix * vec4(center + rotW, 1.0);
}`;

export const CUMULUS_FLOCK_FRAGMENT = /* glsl */ `
in vec2 vFlockUv;
in float vFlockLight;
out vec4 outColor;
void main() {
  float tipTaper = 1.0 - smoothstep(0.18, 0.96, vFlockUv.x);
  float chordMid = 0.56 - vFlockUv.x * 0.24;
  float halfChord = 0.11 + 0.35 * tipTaper;
  float wingMask = 1.0 - smoothstep(halfChord * 0.80, halfChord, abs(vFlockUv.y - chordMid));
  float bodyMask = (1.0 - smoothstep(0.05, 0.13, vFlockUv.x)) * (1.0 - smoothstep(0.26, 0.46, abs(vFlockUv.y - 0.52)));
  float mask = max(wingMask, bodyMask);
  if (mask < 0.25) discard;
  vec3 plumage = mix(vec3(0.98, 0.99, 1.0), vec3(0.16, 0.24, 0.38), smoothstep(0.66, 0.96, vFlockUv.x));
  outColor = vec4(plumage * vFlockLight, mask);
}`;
