// GLSL ES sources for `GpuBoidsFlock.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const BOIDS_RENDER_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.boids-flock — dual WebGL2 + WebGPU instanced boids shader with wing-flap & tail undulation.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_wingMask;
layout(location = 4) in vec4 a_instancePosScale; // xyz = world pos, w = scale
layout(location = 5) in vec4 a_instanceVelMeta;  // xyz = velocity, w = wingPhase + species * 16.0

uniform mat4 u_viewProjection;
uniform vec4 u_flockParams;
uniform vec3 u_speciesColor0;
uniform vec3 u_speciesColor1;
uniform vec3 u_speciesColor2;

out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_color;
out vec2 v_uv;

void main() {
  vec3 vel = a_instanceVelMeta.xyz;
  float spd = length(vel);
  vec3 fwd = spd > 1e-5 ? vel / spd : vec3(0.0, 0.0, 1.0);
  vec3 upRef = abs(fwd.y) < 0.94 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 right = normalize(cross(upRef, fwd));
  vec3 up = cross(fwd, right);

  float meta = a_instanceVelMeta.w;
  float speciesIdx = floor(meta / 16.0);
  float phase = meta - speciesIdx * 16.0;

  vec3 localPos = a_position;
  vec3 localNorm = a_normal;
  float mode = u_flockParams.x;
  float wingAmp = u_flockParams.y;

  if (mode < 0.5 || mode > 1.5) {
    // Birds (0) & butterflies (2): symmetric wing-flap articulation around thorax spine.
    float flapAngle = sin(phase) * wingAmp * a_wingMask;
    float side = localPos.x >= 0.0 ? 1.0 : -1.0;
    float ca = cos(flapAngle * side);
    float sa = sin(flapAngle * side);
    float nx = localPos.x * ca - localPos.y * sa;
    float ny = localPos.x * sa + localPos.y * ca;
    localPos.x = nx;
    localPos.y = ny;
    localNorm = normalize(vec3(localNorm.x * ca - localNorm.y * sa, localNorm.x * sa + localNorm.y * ca, localNorm.z));
  } else {
    // Fish schooling (1): travelling sinusoidal caudal body-tail wave.
    float sway = sin(phase - localPos.z * 5.0) * wingAmp * 0.28 * a_wingMask;
    localPos.x += sway;
  }

  float scale = a_instancePosScale.w;
  vec3 worldPos = a_instancePosScale.xyz + (right * localPos.x + up * localPos.y + fwd * localPos.z) * scale;
  vec3 worldNorm = normalize(right * localNorm.x + up * localNorm.y + fwd * localNorm.z);

  vec3 tint = speciesIdx < 0.5 ? u_speciesColor0 : (speciesIdx < 1.5 ? u_speciesColor1 : u_speciesColor2);
  v_worldPos = worldPos;
  v_normal = worldNorm;
  v_color = tint;
  v_uv = a_uv;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const BOIDS_RENDER_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.boids-flock — dual WebGL2 + WebGPU instanced boids fragment shader.

in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_color;
in vec2 v_uv;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_flockParams;

out vec4 o_color;

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  float ndl = clamp((dot(N, L) + 0.2) / 1.2, 0.0, 1.0);
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  float backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * u_flockParams.w;
  vec3 hemi = mix(v_color * 0.25, u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 wingAccent = mix(vec3(0.88), vec3(1.12), v_uv.y);
  vec3 color = v_color * wingAccent * (hemi + u_sunColor * ndl) + u_sunColor * (backLight * 0.45 + rim * 0.18);
  o_color = vec4(color, 1.0);
}
`;

export const LEAVES_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.swirling-leaves — dual WebGL2 + WebGPU instanced tumbling leaf/petal/confetti shader.

layout(location = 0) in vec2 a_quad;             // [-1..1] x [-1..1]
layout(location = 1) in vec4 a_instancePosSize;  // xyz = pos, w = size
layout(location = 2) in vec4 a_instanceRotPal;   // xyz = euler rad, w = paletteIdx

uniform mat4 u_viewProjection;
uniform vec4 u_leafParams;
uniform vec3 u_palette0;
uniform vec3 u_palette1;
uniform vec3 u_palette2;
uniform vec3 u_palette3;

out vec2 v_uv;
out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_color;

mat3 a3dEulerXYZ(vec3 r) {
  vec3 c = cos(r);
  vec3 s = sin(r);
  return mat3(
    c.y * c.z, c.y * s.z, -s.y,
    s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y,
    c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y
  );
}

void main() {
  mat3 R = a3dEulerXYZ(a_instanceRotPal.xyz);
  float cup = u_leafParams.z * (a_quad.x * a_quad.x - 0.35) * 0.28;
  vec3 local = vec3(a_quad.x, cup, a_quad.y * 1.25) * a_instancePosSize.w;
  vec3 worldPos = a_instancePosSize.xyz + R * local;
  vec3 worldNorm = normalize(R * vec3(0.0, 1.0, 0.0));

  float pIdx = a_instanceRotPal.w;
  vec3 col = pIdx < 0.5 ? u_palette0 : (pIdx < 1.5 ? u_palette1 : (pIdx < 2.5 ? u_palette2 : u_palette3));

  v_uv = a_quad * 0.5 + 0.5;
  v_worldPos = worldPos;
  v_normal = worldNorm;
  v_color = col;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const LEAVES_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.swirling-leaves — petal, autumn leaf, or rectangular confetti cutout + translucent shading.

in vec2 v_uv;
in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec4 u_leafParams;

out vec4 o_color;

void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float mode = u_leafParams.x;
  if (mode < 0.5) {
    // Sakura notched teardrop petal.
    float notch = smoothstep(0.5, 1.0, p.y) * (1.0 - smoothstep(0.0, 0.25, abs(p.x))) * 0.35;
    float d = dot(p * vec2(1.25, 1.0), p * vec2(1.25, 1.0)) + notch;
    if (d > 0.92) discard;
  } else if (mode < 1.5) {
    // Pointed autumn leaf silhouette.
    float taper = mix(1.0, 1.9, abs(p.y));
    float d = dot(vec2(p.x * taper, p.y), vec2(p.x * taper, p.y));
    if (d > 0.95) discard;
  }
  // Mode 2 = confetti rectangular strip (no discard).

  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  float ndl = clamp((dot(N, L) + 0.3) / 1.3, 0.0, 1.0);
  float sss = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * u_leafParams.y;
  vec3 color = v_color * (0.35 + u_sunColor * (ndl + sss * 0.65));
  o_color = vec4(color, 1.0);
}
`;

export const FIREFLIES_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.kuramoto-fireflies — dual WebGL2 + WebGPU bioluminescent firefly billboard shader.

layout(location = 0) in vec2 a_quad;            // [-1..1] x [-1..1]
layout(location = 1) in vec4 a_instancePosSize; // xyz = worldPos, w = size
layout(location = 2) in vec2 a_instanceGlow;    // x = intensity [0..1], y = phase

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform vec4 u_fireflyParams;

out vec2 v_quad;
out float v_intensity;

void main() {
  vec3 center = a_instancePosSize.xyz;
  vec3 toCam = normalize(u_cameraPosition - center + vec3(1e-5, 0.0, 0.0));
  vec3 upRef = abs(toCam.y) < 0.96 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 right = normalize(cross(upRef, toCam));
  vec3 up = cross(toCam, right);

  float glow = max(u_fireflyParams.z, a_instanceGlow.x);
  float radius = a_instancePosSize.w * (0.65 + 0.85 * glow);
  vec3 worldPos = center + (right * a_quad.x + up * a_quad.y) * radius;

  v_quad = a_quad;
  v_intensity = glow;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const FIREFLIES_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.kuramoto-fireflies — soft radial bioluminescent core + halo glow.

in vec2 v_quad;
in float v_intensity;

uniform vec3 u_fireflyColor;
uniform vec4 u_fireflyParams;

out vec4 o_color;

void main() {
  float r2 = dot(v_quad, v_quad);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  float core = exp(-r2 * 14.0);
  float halo = pow(clamp(1.0 - r, 0.0, 1.0), max(1.0, u_fireflyParams.y));
  float energy = (core * 1.4 + halo * 0.65) * v_intensity * u_fireflyParams.x;
  vec3 col = mix(u_fireflyColor, vec3(1.0, 0.98, 0.88), clamp(core * 0.75, 0.0, 1.0)) * energy;
  o_color = vec4(col, clamp(halo * v_intensity, 0.0, 1.0));
}
`;
