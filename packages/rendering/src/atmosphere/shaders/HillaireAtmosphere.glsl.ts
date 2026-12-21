// GLSL ES sources for `HillaireAtmosphere.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const HILLAIRE_SKY_VERTEX_TEMPLATE = (a0: unknown, a1: unknown): string => `#version 300 es
// ${a0} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, ${a1}, 1.0);
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const HILLAIRE_SKY_FRAGMENT_TEMPLATE = (a0: unknown, a1: unknown, a2: unknown, a3: unknown, a4: unknown, a5: unknown, a6: unknown, a7: unknown, a8: unknown, a9: unknown): string => `#version 300 es
// ${a0} fragment
${a1}precision highp float;

uniform mat4 u_invViewProj;
uniform vec3 u_sunDirection;
uniform vec4 u_planetRadii;
uniform vec4 u_rayleigh;
uniform vec4 u_mieScatter;
uniform vec4 u_mieExtinct;
uniform vec4 u_ozone;
uniform vec4 u_ozoneGround;
uniform vec4 u_solar;
uniform vec4 u_discStars;

in vec2 v_clip;
layout(location=0) out vec4 o_color;
${a2}
${a3}

void main() {
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 d = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  vec3 sunDir = normalize(u_sunDirection);

  float rPlanet = u_planetRadii.x;
  float rAtm = u_planetRadii.y;
  float r0 = rPlanet + u_planetRadii.z;
  float mu = clamp(d.y, -1.0, 1.0);
  float cosTheta = clamp(dot(d, sunDir), -1.0, 1.0);

  vec2 hitAtm = a3dHillaireRaySphere(r0, mu, rAtm);
  if (hitAtm.y <= 0.0) {
    o_color = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec2 hitGround = a3dHillaireRaySphere(r0, mu, rPlanet);
  bool hitsGround = mu < 0.0 && hitGround.x > 0.0;
  float tStart = max(0.0, hitAtm.x);
  float tEnd = hitsGround ? min(hitGround.x, hitAtm.y) : hitAtm.y;

  float phaseR = a3dHillaireRayleighPhase(cosTheta);
  float phaseM = a3dHillaireMiePhase(cosTheta, u_mieExtinct.w);

  vec3 L = vec3(0.0);
  vec3 tr = vec3(1.0);
  float prevT = tStart;
  for (int i = 1; i <= ${a4}; i++) {
    float u = float(i) / float(${a5});
    float nextT = tStart + (tEnd - tStart) * (u * u);
    float ds = nextT - prevT;
    float tMid = prevT + ds * 0.5;
    prevT = nextT;

    vec3 pos = vec3(d.x * tMid, r0 + d.y * tMid, d.z * tMid);
    float sr = length(pos);
    float h = max(0.0, sr - rPlanet);
    float localMuSun = clamp(dot(pos / sr, sunDir), -1.0, 1.0);

    vec3 sS; vec3 sT; vec3 rS; vec3 mS;
    a3dHillaireMedium(h, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, sS, sT, rS, mS);
    vec3 sunT = a3dHillaireTransmittance(h, localMuSun, u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, ${a6});
    vec3 ms = a3dHillaireMultiScatter(h, localMuSun, sS, sT, sunT, u_ozoneGround.xyz, u_solar.w, u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w);
    vec3 S = (rS * phaseR + mS * phaseM) * sunT + sS * ms;
    vec3 stepTr = exp(-sT * ds);
    vec3 SInt = (S - S * stepTr) / max(sT, vec3(1e-6));
    L += tr * SInt;
    tr *= stepTr;
  }

  vec3 color = L * u_solar.xyz;
  if (hitsGround) {
    vec3 gp = vec3(d.x * tEnd, r0 + d.y * tEnd, d.z * tEnd);
    float gMuSun = clamp(dot(normalize(gp), sunDir), -1.0, 1.0);
    vec3 gSunT = a3dHillaireTransmittance(0.001, gMuSun, u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, ${a7});
    float amb = 0.045 * clamp(0.5 + 0.5 * sunDir.y, 0.05, 1.0);
    color += tr * (u_ozoneGround.xyz / A3D_HIL_PI) * (max(gMuSun, 0.0) * gSunT + vec3(amb)) * u_solar.xyz;
  } else {
    if (u_discStars.y > 0.5) {
      float disc = smoothstep(u_discStars.x - 0.00025, u_discStars.x + 0.00005, cosTheta);
      float limb = 0.65 + 0.35 * smoothstep(u_discStars.x, 1.0, cosTheta);
      color += tr * u_solar.xyz * (120.0 * disc * limb);
    }
    ${a8}
  }

  vec3 exposed = max(vec3(0.0), color * u_planetRadii.w);
${a9}  o_color = vec4(exposed, 1.0);
}
`;
