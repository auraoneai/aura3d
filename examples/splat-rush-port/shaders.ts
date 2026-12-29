/**
 * GLSL 300 es for Splat's `material.custom` surfaces. The classic look draws surfaces with a two-step toon ramp
 * under one hemisphere light and two directional lights: `mix(0.7, 1.0, smoothstep(0.7 - fw, 0.7 + fw, dot(N, L) * 0.5 + 0.5))`
 * with `fw = fwidth(coord) * 0.5`. Effective light strengths are 0.55 (hemisphere), 0.65 and 0.25 (directionals).
 * Colours are linear; the engine encodes to sRGB on output.
 */

export const TOON_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const SRGB = /* glsl */ `
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}`;

/** Same as TOON_VERTEX plus a per-vertex `tone` (linear RGB) for the merged batches (gates, splatters, particles, clouds). */
export const TOON_TONE_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out vec3 vTone;
void main() {
  vUv = uv;
  vTone = tone;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/**
 * P-01: the toon terms add up to about 1.2 on up-facing surfaces, and with tone mapping off that clipped a fifth of the
 * frame (the deck, clouds and gate tops) to pure white. Values up to SHOULDER pass unchanged; above it they roll off
 * towards 1 so the brightest surfaces keep their speckles and edges.
 */
const SHOULDER = /* glsl */ `
vec3 shoulder(vec3 c) {
  const float k = 0.82;
  vec3 over = max(c - k, vec3(0.0));
  return min(c, vec3(k)) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
}`;

export const toonFragment = (withMap: boolean, withTone = false): string => /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
${withTone ? "in vec3 vTone;" : ""}
out vec4 outColor;
${SRGB}
${SHOULDER}
float ramp(float d) {
  float c = d * 0.5 + 0.5;
  float fw = fwidth(c) * 0.5;
  return mix(0.7, 1.0, smoothstep(0.7 - fw, 0.7 + fw, c));
}
void main() {
  vec3 N = normalize(vNormal);
  if (dot(N, cameraPosition - vWorld) < 0.0) N = -N;
  vec3 base = baseColor;
${withTone ? "base *= vTone;" : ""}
${withMap ? "base *= srgbToLinear(texture(map, vUv).rgb);" : ""}
  vec3 sky = vec3(1.0);
  vec3 ground = vec3(0.1845, 0.2462, 0.4020); // #7788aa
  vec3 hemi = mix(ground, sky, 0.5 * N.y + 0.5) * 0.55;
  vec3 L1 = normalize(vec3(6.0, 12.0, 6.0));
  vec3 L2 = normalize(vec3(-6.0, 8.0, -6.0));
  vec3 fill = vec3(0.3185, 0.4969, 1.0); // #99bbff
  vec3 lit = hemi + vec3(0.65) * ramp(dot(N, L1)) + fill * 0.25 * ramp(dot(N, L2));
  outColor = vec4(shoulder(base * lit) + emissive, alpha);
}`;

/** Sky dome vertex stage (the carnival sky; the original look draws the engine `sky.gradient`, `daySkyOptions`). */
export const SKY_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Unlit white with an alpha uniform: speed streaks and the shield bubble. */
export const FLAT_VERTEX = /* glsl */ `
void main() { gl_Position = modelViewProjectionMatrix * vec4(position, 1.0); }`;

export const FLAT_FRAGMENT = /* glsl */ `
out vec4 outColor;
void main() { outColor = vec4(baseColor, alpha); }`;

/** Flat colour times a per-vertex `tone`: the gate and ball colour symbols (white disc, dark mark) and the guide ring. */
export const FLAT_TONE_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vTone;
void main() {
  vTone = tone;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const FLAT_TONE_FRAGMENT = /* glsl */ `
in vec3 vTone;
out vec4 outColor;
void main() { outColor = vec4(baseColor * vTone, alpha); }`;

/** Round shadow with a crisp edge (the original's toon shadow), drawn over a unit quad's uv. */
export const SHADOW_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const SHADOW_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = alpha * (1.0 - smoothstep(0.86, 1.0, d));
  outColor = vec4(baseColor, a);
}`;

/** GU47 phase 4: crisp cel gate shadow, a hard-edged strip (anti-aliased across its width) that fades a little towards its far end. */
export const GATE_SHADOW_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float across = abs(vUv.x - 0.5) * 2.0;
  float fw = fwidth(across) + 1e-3;
  float a = alpha * (1.0 - smoothstep(0.8 - fw, 0.8 + fw, across)) * (1.0 - 0.3 * vUv.y);
  outColor = vec4(baseColor, a);
}`;

/* ================================================================== GU47 WP-26 carnival look (`?look=carnival`)
 * The original programs above stay byte-for-byte for `?look=original`. The carnival programs read their light, sky and
 * haze from `cr*` uniforms written from the look table (`look.ts`), so the time of day is a uniform change, not a new
 * program. Linear colours; the engine encodes to sRGB on output (tone mapping stays "none"). */

/** Toon vertex plus the object-space position (`vLocal`) the painted-canvas deck pattern is anchored to. */
export const CARNIVAL_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec3 vLocal;
out vec2 vUv;
void main() {
  vUv = uv;
  vLocal = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

export const CARNIVAL_TONE_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vLocal;
out vec2 vUv;
out vec3 vTone;
void main() {
  vUv = uv;
  vTone = tone;
  vLocal = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/**
 * CR-AN1 gate program: the tone vertex plus a wobble of the CR-M3 paint drips. `uv` = (phase, weight) on drip vertices and
 * weight 0 on the posts and bar; `crWobble` = (time s, amplitude m, frequency Hz). Amplitude 0 (reduced motion) is the
 * tone vertex exactly. The drips sway sideways and stretch a little as they swing down.
 */
export const CARNIVAL_GATE_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vLocal;
out vec2 vUv;
out vec3 vTone;
void main() {
  vUv = uv;
  vTone = tone;
  float w = uv.y * uv.y;
  float s = sin(6.2831853 * (crWobble.z * crWobble.x + uv.x));
  vec3 p = position + vec3(crWobble.y * w * s, -crWobble.y * w * (0.6 + 0.4 * s), 0.0);
  vLocal = p;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

/** Anti-aliased step: the cel edge stays one pixel wide at any distance. */
const BAND = /* glsl */ `
float band(float d, float edge) {
  float fw = fwidth(d) * 0.5 + 1e-4;
  return smoothstep(edge - fw, edge + fw, d);
}`;

/** CR-S3: exp2 haze towards the painted horizon colour. */
const HAZE = /* glsl */ `
vec3 haze(vec3 c, vec3 world) {
  float d = crFogDensity * length(world - cameraPosition);
  return mix(c, crFogColor, 1.0 - exp(-d * d));
}`;

/**
 * GU47 phase 4: lacquered-deck planar reflection, traced analytically (no extra pass, no draw). The reflected view ray from
 * the deck top is tested against the nearest eight gates (`crGateP0/1` columns: world x, world z, height scale, alive) as
 * two posts and a bar in the gate's plane (the 0.32-scale gate: posts at x +-0.85, radius 0.15, bar at y 1.57), and against
 * the ball (`crBall` = world centre, radius). `crMirror` = (gate/ball strength, dome strength, fade height m): the
 * reflection softens with height above the deck like a glossy enamel coat. Off everywhere but the carnival deck.
 */
const MIRROR = /* glsl */ `
float gateHit(vec3 P, vec3 R, vec4 g) {
  if (g.w < 0.5 || abs(R.z) < 1e-4) return -1.0;
  float t = (g.y - P.z) / R.z;
  if (t < 0.02) return -1.0;
  vec3 H = P + R * t;
  float hx = H.x - g.x, hy = H.y / max(g.z, 1e-3);
  bool post = abs(abs(hx) - 0.85) < 0.15 && hy > 0.0 && hy < 1.6;
  bool bar = abs(hy - 1.57) < 0.17 && abs(hx) < 1.16;
  return post || bar ? t : -1.0;
}
void nearestGate(vec3 P, vec3 R, vec4 g, vec3 tone, inout float best, inout vec3 col) {
  float t = gateHit(P, R, g);
  if (t > 0.0 && t < best) { best = t; col = tone; }
}
`;
const MIRROR_APPLY = /* glsl */ `
  if (N.y > 0.5) {
    vec3 Dv = normalize(vWorld - cameraPosition);
    vec3 Rm = vec3(Dv.x, -Dv.y, Dv.z);
    Rm.x += 0.012 * sin(vLocal.z * 3.1 + vLocal.x * 0.7);
    vec3 P = vec3(vWorld.x, 0.0, vWorld.z);
    float best = 1e4;
    vec3 col = vec3(0.0);
    nearestGate(P, Rm, crGateP0[0], crGateT0[0].rgb, best, col);
    nearestGate(P, Rm, crGateP0[1], crGateT0[1].rgb, best, col);
    nearestGate(P, Rm, crGateP0[2], crGateT0[2].rgb, best, col);
    nearestGate(P, Rm, crGateP0[3], crGateT0[3].rgb, best, col);
    nearestGate(P, Rm, crGateP1[0], crGateT1[0].rgb, best, col);
    nearestGate(P, Rm, crGateP1[1], crGateT1[1].rgb, best, col);
    nearestGate(P, Rm, crGateP1[2], crGateT1[2].rgb, best, col);
    nearestGate(P, Rm, crGateP1[3], crGateT1[3].rgb, best, col);
    vec3 oc = P - crBall.xyz;
    float bb = dot(oc, Rm), cc = dot(oc, oc) - crBall.w * crBall.w, disc = bb * bb - cc;
    if (crBall.w > 0.0 && disc > 0.0) {
      float t = -bb - sqrt(disc);
      if (t > 0.0 && t < best) { best = t; col = crBallTone; }
    }
    float mirrorDome = crMirror.y * schlick * 2.5;
    c = mix(c, dome * 1.1, clamp(mirrorDome, 0.0, 0.5));
    if (best < 1e3) {
      float h = (P + Rm * best).y;
      vec3 refl = col * (crSkyFill * 0.9 + crSunColor * 0.75 + crBounce * 0.4);
      c = mix(c, refl, crMirror.x * (1.0 - 0.35 * smoothstep(0.0, crMirror.z, h)));
    }
  }
`;

/**
 * Carnival toon (CR-L1 sun / sky fill / rose bounce, CR-L2 stepped warm rim, CR-M1 stepped wet-paint highlight that dries
 * with the splatter's age, CR-M2 painted-canvas weave and brush streaks, CR-S3 haze).
 * `crDry` = (ball z, road speed m/s, dry seconds); dry seconds 0 means "always wet" (the ball).
 * `crCanvas` = (weave, streak) amplitudes; 0 on every surface but the deck.
 * GU47 phase 3: `crSkyReflect` adds a stepped sky reflection, hue-neutral so gate colours keep reading: a pale sky
 * window where the reflected ray points up and a thin horizon-colour line at grazing angles, scaled by `crGloss`; `crContact` = (fade height m, strength) darkens props where they meet the deck (strength 0 = off).
 */
export const carnivalToonFragment = (withMap: boolean, withTone = false, mirror = false): string => /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
${withTone ? "in vec3 vTone;" : ""}
out vec4 outColor;
${SRGB}
${SHOULDER}
${BAND}
${HAZE}
${mirror ? MIRROR : ""}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 base = baseColor;
${withTone ? "  base *= vTone;" : ""}
${withMap ? "  base *= srgbToLinear(texture(map, vUv).rgb);" : ""}
  float wet = crDry.z > 0.0 ? 1.0 - clamp((vWorld.z - crDry.x) / max(crDry.y * crDry.z, 1e-3), 0.0, 1.0) : 1.0;
  float deckTop = step(0.001, crCanvas.x + crCanvas.y) * step(0.5, N.y);
  float centerLane = (1.0 - smoothstep(0.16, 0.44, abs(vUv.x - 0.5))) * deckTop;
  if (crCanvas.x + crCanvas.y > 0.0) {
    float weave = sin(vLocal.x * 34.0) * sin(vLocal.z * 32.0);
    float streak = sin(vLocal.x * 2.3 + sin(vLocal.z * 0.61) * 2.4 + vLocal.z * 0.17);
    base *= 1.0 + crCanvas.x * weave * (1.0 - 0.55 * centerLane) + crCanvas.y * streak;
    N = normalize(N + vec3(cos(vLocal.x * 34.0) * 0.028, 0.0, cos(vLocal.z * 32.0) * 0.028) * deckTop * (1.0 - 0.7 * centerLane));
    /* GU47 phase 3: painted rail shadows on the deck top (u runs across the deck): a wide band inside the left rail, whose
     * shadow the low sun (azimuth -35, ahead-left) throws onto the deck, and a thin contact band inside the right rail. */
    float railShade = max(1.0 - band(vUv.x, 0.085), band(vUv.x, 0.972)) * step(0.5, N.y);
    base *= 1.0 - 0.3 * railShade;
  }
  /* Raised 3D wet-ink meniscus specular on ground splatters (preserving sculpted 3D puddle & crown droplet normals) */
  float splatMask = step(0.001, crDry.z);
  vec3 splatN = normalize(vec3(N.x * 2.45, max(N.y, 0.58), N.z * 2.45));
  float inkRippleX = cos(vWorld.x * 9.5 + sin(vWorld.z * 7.8) * 1.6) * 0.045 * wet * splatMask;
  float inkRippleZ = cos(vWorld.z * 9.1 - sin(vWorld.x * 7.3) * 1.5) * 0.045 * wet * splatMask;
  vec3 Ns = normalize(mix(N, splatN, splatMask) + vec3(inkRippleX, 0.0, inkRippleZ));
  float meniscusRim = smoothstep(0.04, 0.34, length(Ns.xz)) * splatMask;
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), splatMask * 0.65));
  float ndv = abs(dot(Ns, V));
  float inkFw = max(fwidth(ndv) * 0.85, 0.02);
  vec3 splatVivid = pow(max(base, vec3(1e-4)), vec3(0.88)) * (1.12 - 0.14 * meniscusRim + 0.10 * wet);
  base = mix(base, splatVivid, splatMask);
${!withTone ? /* glsl */ `
  /* Glossy translucent wet slime-gel orb shading (hero paint ball) vs enamel rails */
  float slimeGel = step(0.60, crGloss) * step(0.50, crClearcoat.x) * (1.0 - splatMask);
  if (crGloss > 0.45) {
    float swirl = 0.5 + 0.5 * sin(vLocal.x * 5.8 + sin(vLocal.y * 5.2 - vLocal.z * 4.4) * 1.85);
    float gelWave = 0.5 + 0.5 * sin(vLocal.y * 9.2 + sin(vLocal.x * 7.4 + vLocal.z * 6.8) * 1.5);
    float meridian = 1.0 - smoothstep(0.032, 0.13, abs(vLocal.z));
    vec3 deepGel = pow(max(base, vec3(1e-4)), vec3(1.24)) * 0.78;
    vec3 brightGel = mix(base * 1.24, vec3(1.0, 0.98, 0.95), 0.22);
    float coreThick = pow(max(dot(Ns, V), 0.0), 1.35);
    vec3 marbled = mix(deepGel, brightGel, smoothstep(0.16, 0.84, swirl * 0.72 + gelWave * 0.28));
    marbled = mix(marbled, mix(base * 1.18, vec3(1.0, 0.98, 0.96), 0.28), meridian * 0.44);
    /* Translucent slime-gel depth: richer jelly core, luminous refracted subsurface margin */
    vec3 gelBody = mix(brightGel * 1.08, marbled, 0.42 + 0.58 * coreThick);
    base = mix(marbled, gelBody, slimeGel);
    Ns = normalize(Ns + vec3(sin(vLocal.y * 8.4 + vLocal.z * 6.2), sin(vLocal.z * 7.8 - vLocal.x * 6.5), sin(vLocal.x * 8.1 + vLocal.y * 6.9)) * (0.028 * slimeGel));
  }` : ""}
  float d = dot(N, crSunDir);
  float lit = band(d, 0.04) * 0.8 + band(d, 0.5) * 0.2;
  float effLit = mix(lit, max(lit, 0.84), splatMask);
  vec3 hemi = mix(crGround, crSkyFill, 0.5 * N.y + 0.5);
  vec3 bounce = crBounce * band(dot(N, normalize(crBounceDir)), 0.1);
  vec3 c = base * (hemi + crSunColor * effLit + bounce) + base * ((0.24 + 0.18 * meniscusRim * wet) * splatMask);
  float fres = 1.0 - max(dot(Ns, V), 0.0);
  float rimSide = clamp(d + 0.6, 0.0, 1.0);
  c += crRim * band(fres, crRimThreshold) * (0.35 + 0.65 * rimSide);
${!withTone ? /* glsl */ `
  /* Translucent slime-gel subsurface backlighting + internal caustic glow on the hero orb */
  if (slimeGel > 0.5) {
    float sssBack = pow(clamp(dot(V, normalize(-crSunDir + Ns * 0.45)), 0.0, 1.0), 2.8);
    float gelRim = pow(fres, 2.2);
    vec3 sssTint = mix(base * 1.45, crSunColor * 1.15, 0.35);
    c += sssTint * (sssBack * 0.52 + gelRim * 0.34) * wet;
  }` : ""}
  vec3 H = normalize(crSunDir + V);
  float nh = max(dot(Ns, H), 0.0);
  float effGloss = mix(crGloss + centerLane * 0.24, 0.72 + 0.38 * meniscusRim, splatMask);
  float effShine = mix(crShininess, mix(62.0, 138.0, meniscusRim), splatMask);
  float spec = mix(band(pow(nh, effShine), 0.45), pow(nh, effShine), splatMask);
  float coatPin = pow(nh, effShine * 2.4) * step(0.2, effGloss);
  float meniscusPin = pow(nh, 220.0) * (0.35 + 1.45 * meniscusRim) * splatMask;
  c += crSunColor * (spec * effGloss * 1.38 + coatPin * effGloss * 0.52 + meniscusPin * 1.55) * wet;
  vec3 R = reflect(-V, Ns);
  float skyWin = band(R.y, 0.3) * (1.0 - band(fres, 0.78));
  float horizonLine = (band(R.y, -0.04) - band(R.y, 0.05)) * band(fres, 0.35);
  vec3 skyRefl = mix(mix(crFogColor, crEnvRose, 0.6) * 0.75, mix(vec3(0.78, 0.84, 1.0), crEnvTop * 1.6, 0.35) * 0.7, band(R.y, 0.5));
  c += (skyRefl * skyWin + crFogColor * 0.9 * horizonLine) * effGloss * crSkyReflect * wet;
  /* GU47 phase 4: dielectric F0 <= 0.04 environment reflection + wet meniscus Fresnel & slime-gel iridescence */
  float schlick = 0.035 + 0.965 * pow(fres, 5.0) * (1.0 - 0.55 * splatMask);
  vec3 dome = mix(crFogColor, crEnvTop, smoothstep(-0.05, 0.5, R.y));
  vec3 irid = (0.5 + 0.5 * cos(6.2831853 * (fres * 1.25 + vec3(0.0, 0.33, 0.67)))) * step(0.45, crGloss) * (1.0 - splatMask) * 0.22;
  c += dome * schlick * (crEnv + centerLane * 0.35 + meniscusRim * 0.95 * wet) + irid * schlick * wet;
  /* 5.7.1 dielectric clearcoat gloss on player ball, gate frames & raised wet-ink meniscus lip */
  float ccWeight = mix(crClearcoat.x, 0.58 * meniscusRim, splatMask);
  float ccAlpha = max(crClearcoat.y * crClearcoat.y, 0.002);
  float ccDenom = nh * nh * (ccAlpha * ccAlpha - 1.0) + 1.0;
  float ccD = (ccAlpha * ccAlpha) / max(3.14159265 * ccDenom * ccDenom, 1e-4);
  float ccFres = 0.04 + 0.96 * pow(fres, 5.0);
  c += (crSunColor * min(ccD * 0.095, 1.65) + dome * ccFres * 0.42) * ccWeight * wet;
${mirror ? MIRROR_APPLY : ""}
  c *= 1.0 - crContact.y * (1.0 - splatMask) * (1.0 - smoothstep(0.0, crContact.x, vWorld.y));
  float inkMask = step(0.001, crInk.w) * (1.0 - splatMask) * (1.0 - smoothstep(crInk.w - inkFw, crInk.w + inkFw, ndv));
  c = mix(c, crInk.rgb, inkMask * 0.88);
  c = mix(c, crNear.rgb, crNear.w * (1.0 - smoothstep(16.0, 40.0, length(vWorld - cameraPosition))));
  outColor = vec4(haze(shoulder(c), vWorld) + emissive, alpha);
}`;

/** CR-S2 sunset-lit clouds: apricot tops, lilac shadows, two cel steps; hazed like the road. */
export const CARNIVAL_CLOUD_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${SHOULDER}
${BAND}
${HAZE}
void main() {
  vec3 N = normalize(vNormal);
  float d = dot(N, crSunDir) * 0.7 + N.y * 0.3;
  // The bright tops lose their contrast close to the camera, where they sweep over the sea several times a second.
  float top = mix(band(d, 0.08) * 0.75 + band(d, 0.55) * 0.25, 0.25, 0.8 * (1.0 - smoothstep(40.0, 95.0, length(vWorld - cameraPosition))));
  vec3 c = mix(crCloudShadow, crCloudTop, top) * vTone;
  outColor = vec4(haze(shoulder(c), vWorld), alpha);
}`;

/**
 * CR-S1 five-stop sunset dome: lilac cloud sea below the painted horizon, apricot horizon, rose band, dusky upper sky,
 * ink-teal zenith; a 1.6 degree sun disc with a halo, cirrus bands, and a star layer whose opacity follows the time of
 * day. `crHorizonY` is the sin(elevation) of the painted horizon (the camera looks down on the road, so it sits low);
 * `crSunSize` = (disc radius, halo radius) in degrees. The disc is brighter than 1 so the bloom threshold picks it up.
 */
export const CARNIVAL_SKY_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float u = (dir.y - crHorizonY) / (1.0 - crHorizonY);
  vec3 c;
  if (u < 0.0) {
    c = mix(crHorizon, crSea, smoothstep(0.0, 0.12, -u));
  } else {
    c = mix(crHorizon, crRose, smoothstep(0.0, 0.08, u));
    c = mix(c, crUpper, smoothstep(0.08, 0.26, u));
    c = mix(c, crZenith, smoothstep(0.26, 0.7, u));
  }
  float az = atan(dir.x, -dir.z);
  float wave = sin(az * 9.0 + sin(az * 3.0) * 1.4) * sin(u * 46.0 + az * 4.0);
  float cirrus = smoothstep(0.62, 0.95, wave) * smoothstep(0.02, 0.1, u) * (1.0 - smoothstep(0.3, 0.55, u)) * crCirrus;
  c = mix(c, mix(crRose, crHorizon, 0.55) * 1.12, cirrus);
  vec2 cell = vec2(az * 40.0, u * 40.0);
  vec2 id = floor(cell);
  float h = hash12(id);
  vec2 jitter = vec2(hash12(id + 17.0), hash12(id + 31.0)) * 0.6 + 0.2;
  float star = step(0.986, h) * (1.0 - smoothstep(0.05, 0.11, length(fract(cell) - jitter))) * smoothstep(0.15, 0.3, u);
  c += vec3(1.0, 0.94, 0.86) * star * crStars;
  float ang = degrees(acos(clamp(dot(dir, crSunDisc), -1.0, 1.0)));
  c += crSunColor * 0.55 * exp(-2.5 * ang / crSunSize.y);
  float disc = 1.0 - smoothstep(crSunSize.x * 0.82, crSunSize.x, ang);
  c = mix(c, crSunColor * 1.5 + vec3(0.25), disc);
  outColor = vec4(c, 1.0);
}`;

/** CR-S2 scrolling lilac cloud sea under the road: two octaves of soft puffs drifting with the clouds, hazed far out. */
export const CARNIVAL_SEA_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
${HAZE}
float puff(vec2 p) {
  return 0.5 + 0.25 * sin(p.x) * sin(p.y) + 0.25 * sin(p.x * 2.3 + p.y * 1.7) * sin(p.y * 2.1 - p.x * 0.6);
}
void main() {
  vec2 p = vLocal.xz * 0.045 + vec2(0.0, crScroll);
  float m = puff(p * 3.0) * 0.65 + puff(p * 7.0 + 3.1) * 0.35;
  vec3 c = crSea * (0.86 + 0.24 * smoothstep(0.35, 0.75, m));
  outColor = vec4(haze(c, vWorld), 1.0);
}`;

/**
 * Translucent liquid-pigment gate curtain inside each carnival arch (`CARNIVAL_TONE_VERTEX`):
 * downward meniscus drip waves, crisp post/bar rim glow, and a subtle colour-blind shape watermark
 * (circle / triangle / square / cross) derived from the gate pigment `vTone`.
 */
export const CARNIVAL_CURTAIN_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${HAZE}
void main() {
  vec2 p = (vUv - vec2(0.5, 0.52)) * vec2(2.1, 2.0);
  float ripple = 0.5 + 0.5 * sin(vUv.x * 22.0 + sin(vUv.y * 8.0 + crTime * 2.8) * 1.4);
  float dripMeniscus = smoothstep(0.58, 1.0, vUv.y) * (0.65 + 0.35 * sin(vUv.x * 18.84955));
  float postRim = smoothstep(0.32, 0.5, abs(vUv.x - 0.5));
  float dCircle = abs(length(p) - 0.44) - 0.055;
  vec2 tp = vec2(abs(p.x), p.y + 0.14);
  float dTri = abs(max(tp.x * 0.866025 + tp.y * 0.5, -tp.y) - 0.34) - 0.05;
  vec2 sp = abs(p);
  float dSq = abs(max(sp.x, sp.y) - 0.38) - 0.052;
  float dCross = abs(min(max(sp.x - 0.12, sp.y - 0.42), max(sp.x - 0.42, sp.y - 0.12))) - 0.04;
  float lowBlue = step(vTone.b, 0.2);
  float warmGreen = step(0.2, vTone.g);
  float coolCyan = step(vTone.r, vTone.g);
  float dWarm = mix(dCircle, dTri, warmGreen);
  float dCool = mix(dCross, dSq, coolCyan);
  float dMark = mix(dCool, dWarm, lowBlue);
  float mFw = max(fwidth(dMark) * 0.85, 0.012);
  float mark = 1.0 - smoothstep(-mFw, mFw, dMark);
  float scallop = 1.0 - smoothstep(0.93, 0.995, vUv.y + 0.028 * abs(sin(vUv.x * 15.70796)));
  vec3 sheen = mix(vTone, vec3(1.0), 0.30 * (dripMeniscus + postRim * 0.65) + 0.54 * mark);
  float a = alpha * clamp(0.05 + 0.05 * ripple + 0.24 * dripMeniscus + 0.24 * postRim + 0.35 * mark, 0.0, 0.56);
  a *= smoothstep(0.0, 0.08, vUv.y) * (0.72 + 0.28 * scallop);
  outColor = vec4(haze(sheen, vWorld), a);
}`;

/**
 * Chroma ink-droplet flipbook burst (`SHADOW_VERTEX`) sampling the 8x4 `createFlipbookAtlas("ink")` sheet.
 */
export const CARNIVAL_INK_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
${SRGB}
void main() {
  float f = clamp(floor(crFrame), 0.0, 31.0);
  float col = mod(f, 8.0);
  float row = floor(f / 8.0);
  vec2 suv = vec2((col + clamp(vUv.x, 0.02, 0.98)) / 8.0, (row + clamp(1.0 - vUv.y, 0.02, 0.98)) / 4.0);
  vec4 tex = texture(map, suv);
  vec3 ink = baseColor * (1.12 + 0.42 * srgbToLinear(tex.rgb).r);
  outColor = vec4(ink, tex.a * alpha);
}`;

/**
 * 6.4.2 Chromatic gate-burst shockwave ring: expanding RGB prism-dispersed shockwave + scalloped wet-paint ripple corona
 * fired on every matched gate crossing in carnival mode.
 * `crBurst` = (progress 0..1, maxRadius, intensity, activeFlag).
 */
export const CARNIVAL_SHOCKWAVE_VERTEX = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  float t = clamp(crBurst.x, 0.0, 1.0);
  float ease = 1.0 - pow(1.0 - t, 2.4);
  float radius = mix(0.65, crBurst.y, ease) * step(0.5, crBurst.w);
  vec3 p = vec3(position.x * radius, position.y + 0.06 * sin(t * 3.14159265), position.z * radius);
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const CARNIVAL_SHOCKWAVE_FRAGMENT = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
void main() {
  float t = clamp(crBurst.x, 0.0, 1.0);
  float isLive = step(0.5, crBurst.w);
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float ang = atan(q.y, q.x);
  float scallop = 0.032 * sin(ang * 10.0 + t * 9.0) + 0.018 * cos(ang * 16.0 - t * 6.5);
  float front = mix(0.28, 0.88, 1.0 - pow(1.0 - t, 1.8));
  float rw = mix(0.11, 0.055, t);
  float disp = mix(0.058, 0.022, t);
  /* RGB chromatic dispersion split rings */
  float dR = (r - (front + disp + scallop)) / rw;
  float dG = (r - (front + scallop)) / (rw * 0.92);
  float dB = (r - (front - disp + scallop)) / rw;
  float dE = (r - (front * 0.68 - scallop * 0.6)) / (rw * 0.85);
  float ringR = exp(-(dR * dR));
  float ringG = exp(-(dG * dG));
  float ringB = exp(-(dB * dB));
  /* Trailing secondary caustic ripple */
  float echo = exp(-(dE * dE)) * 0.55;
  vec3 prism = vec3(ringR * 1.25, ringG * 1.15, ringB * 1.35);
  vec3 pigment = mix(crColor * 1.35, vec3(1.0, 0.98, 0.95), 0.32 * ringG);
  vec3 col = pigment * (ringG * 0.85 + echo) + prism * mix(vec3(1.0), crColor + vec3(0.35), 0.45) * 0.85;
  float fade = (1.0 - smoothstep(0.45, 1.0, t)) * (1.0 - smoothstep(0.88, 1.0, r)) + vWorld.y * 0.0;
  float a = clamp((max(max(ringR, ringG), ringB) + echo * 0.6) * fade * crBurst.z * isLive, 0.0, 1.0);
  if (a < 0.004) discard;
  outColor = vec4(col * crBurst.z, a);
}`;

/**
 * 6.4.2 Single-draw GPU-animated bouncing glossy 3D paint droplets exploding radially from matched gates with
 * multi-bounce elastic gravity arcs off the deck plane + velocity squash-and-stretch + clearcoat wet specular.
 * `tone` attribute encodes `(azimuthRad, radialSpeed, launchVelY)` per droplet; `uv.x` = radius scale, `uv.y` = delay/seed.
 * `crDrop` = (ageSec, durationSec, gravity, activeFlag).
 */
export const CARNIVAL_DROPLETS_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vNormal;
out vec3 vWorld;
out float vFade;
void main() {
  float isLive = step(0.5, crDrop.w);
  float dur = max(crDrop.y, 0.1);
  float t = max(0.0, crDrop.x - uv.y * 0.045);
  float life = clamp(t / dur, 0.0, 1.0);
  float az = tone.x;
  float vRad = tone.y;
  float vy0 = tone.z;
  float g = max(crDrop.z, 1.0);
  float yStart = 0.72;
  float floorY = 0.095;
  /* Exact 3-arc elastic bounce trajectory off y = floorY */
  float hDrop = max(yStart - floorY, 0.01);
  float vImp1 = sqrt(vy0 * vy0 + 2.0 * g * hDrop);
  float t1 = (vy0 + vImp1) / g;
  float vy1 = vImp1 * 0.56;
  float t2 = t1 + (2.0 * vy1) / g;
  float vy2 = vy1 * 0.50;
  float yPos = floorY;
  float curVy = 0.0;
  float squash = 0.0;
  if (t < t1) {
    yPos = yStart + vy0 * t - 0.5 * g * t * t;
    curVy = vy0 - g * t;
  } else if (t < t2) {
    float tb = t - t1;
    yPos = floorY + vy1 * tb - 0.5 * g * tb * tb;
    curVy = vy1 - g * tb;
    squash = exp(-tb * 28.0) * 0.42;
  } else {
    float tb = t - t2;
    yPos = floorY + max(0.0, vy2 * tb - 0.5 * g * tb * tb);
    curVy = vy2 - g * tb;
    squash = exp(-tb * 24.0) * 0.28;
  }
  yPos = max(yPos, floorY);
  /* Radial travel with gentle ground-bounce drag */
  float drag = 1.0 - exp(-t * 1.15);
  float dist = vRad * (drag / 1.15);
  vec3 center = vec3(cos(az) * dist, yPos, sin(az) * dist);
  float popIn = smoothstep(0.0, 0.04, life);
  float popOut = 1.0 - smoothstep(0.68, 1.0, life);
  float rScale = uv.x * popIn * popOut * isLive;
  float stretchY = (1.0 + clamp(abs(curVy) * 0.035, 0.0, 0.48)) * (1.0 - squash);
  float stretchXZ = (1.0 / sqrt(max(stretchY, 0.45))) * (1.0 + squash * 0.45);
  vec3 localP = vec3(position.x * stretchXZ, position.y * stretchY, position.z * stretchXZ) * rScale;
  vec3 p = center + localP;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normalize(vec3(normal.x / max(stretchXZ, 0.2), normal.y / max(stretchY, 0.2), normal.z / max(stretchXZ, 0.2))));
  vFade = popOut * isLive;
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

export const CARNIVAL_DROPLETS_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in float vFade;
out vec4 outColor;
void main() {
  if (vFade < 0.01) discard;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  float ndl = max(dot(N, crSunDir), 0.0);
  float fres = 1.0 - max(dot(N, V), 0.0);
  vec3 H = normalize(crSunDir + V);
  float nh = max(dot(N, H), 0.0);
  /* Glossy wet slime-paint droplet shading */
  vec3 core = mix(crColor * 0.85, crColor * 1.38, 0.35 + 0.65 * smoothstep(0.05, 0.85, ndl));
  float sss = pow(clamp(dot(V, normalize(-crSunDir + N * 0.4)), 0.0, 1.0), 2.5);
  vec3 col = core + crColor * (sss * 0.55 + pow(fres, 2.2) * 0.45);
  float spec = pow(nh, 64.0) * 0.95 + pow(nh, 200.0) * 1.65;
  col += crSunColor * spec + vec3(0.95, 0.97, 1.0) * (0.08 + 0.55 * pow(fres, 4.0));
  outColor = vec4(col, clamp(vFade * 0.96, 0.0, 1.0));
}`;
