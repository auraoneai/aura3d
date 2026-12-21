/**
 * WebGL2 transform-feedback twin of `GPU_PARTICLES_SCENE_COMPUTE_WGSL` for `effects.gpuParticles`.
 *
 * One `gl.drawArrays(POINTS, 0, count)` with RASTERIZER_DISCARD runs this vertex shader once per particle slot
 * (`gl_VertexID` = slot index, the WGSL `global_invocation_id.x`). It reads the slot's state from the previous buffer
 * (4 vec4 attributes) and writes, interleaved, the next state followed by the 16-float §6.2.1 particle instance
 * (8 vec4 varyings = 128 bytes per particle). The particle draw then reads the instance half of the same buffer as
 * instanced attributes (offset 64, stride 128), so nothing comes back to the CPU.
 *
 * The integration, curl turbulence, drag, looping respawn (same PCG hash and seeds), colour ramp, spin and collision
 * are line-for-line the WGSL kernel. The depth variant samples this frame's opaque depth copy with `texelFetch` (same
 * screen-space test, linearisation and reconstructed normal); the ground variant bounces off `groundY`.
 *
 * Uniforms: `u_p[21]` is the `SceneParticleParams` block packed exactly as for WGSL (84 floats, vec4 order:
 * dtTimeCountSeed, gravityDrag, curlParams, collisionCfg, emitterOrigin, emitterDirSpeed, ranges, colorStart, colorEnd,
 * cameraPosSizeMax, cameraForwardLoop, viewProj (4), invViewProj (4), depthLinearize, frameInfo); `u_sceneDepth` is
 * the depth texture (depth variant only).
 */

/** Varyings captured by transform feedback, in buffer order (INTERLEAVED_ATTRIBS). */
export const GPU_PARTICLES_TF_VARYINGS: readonly string[] = [
  "v_posAge", "v_velLife", "v_color", "v_sizeRotFlags",
  "v_posSize", "v_velStretch", "v_instColor", "v_rotFrameMisc"
];

/** State attributes the TF vertex shader reads (byte offsets 0, 16, 32, 48 of each 128-byte record). */
export const GPU_PARTICLES_TF_ATTRIBUTES: readonly string[] = ["a_posAge", "a_velLife", "a_color", "a_sizeRotFlags"];

/** Floats per particle record: 16 state + 16 instance. */
export const GPU_PARTICLES_TF_RECORD_FLOATS = 32;
/** Bytes per particle record. */
export const GPU_PARTICLES_TF_RECORD_BYTES = GPU_PARTICLES_TF_RECORD_FLOATS * 4;
/** Byte offset of the §6.2.1 instance inside a record. */
export const GPU_PARTICLES_TF_INSTANCE_OFFSET = 64;

function vertexSource(depth: boolean): string {
  const depthDecl = depth ? "uniform highp sampler2D u_sceneDepth;\n" : "";
  const depthHelpers = depth ? /* glsl */ `
float sceneViewZ(float depth0) {
  vec4 lin = P_DEPTH_LINEARIZE;
  if (lin.w == 2.0) return lin.x * pow(lin.y / lin.x, depth0);
  float depth = depth0;
  if (lin.w > 0.5) depth = 1.0 - depth;
  if (lin.z > 0.5) return mix(lin.x, lin.y, depth);
  return lin.x * lin.y / max(lin.y - depth * (lin.y - lin.x), 1e-4);
}

bool sceneDepthCovered(float depth0) {
  return P_DEPTH_LINEARIZE.w == 1.0 ? depth0 > 0.000001 : depth0 < 0.999999;
}

vec3 unprojectDepth(vec2 uv, float viewZ) {
  vec2 ndc = vec2(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  vec4 clip = P_INV_VIEW_PROJ * vec4(ndc, 0.5, 1.0);
  vec3 worldRayPt = clip.xyz / (abs(clip.w) < 1e-5 ? 1e-5 : clip.w);
  vec3 camPos = P_CAMERA_POS_SIZE_MAX.xyz;
  vec3 rayDir = normalize(worldRayPt - camPos);
  float cosTheta = max(0.15, dot(rayDir, P_CAMERA_FORWARD_LOOP.xyz));
  return camPos + rayDir * (viewZ / cosTheta);
}
` : "";
  const collision = depth ? /* glsl */ `
      vec4 clipP = P_VIEW_PROJ * vec4(pos, 1.0);
      if (clipP.w > 1e-4) {
        vec2 ndc = clipP.xy / clipP.w;
        vec2 uv = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
        if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
          ivec2 dim = textureSize(u_sceneDepth, 0);
          ivec2 maxCoord = max(dim - ivec2(1), ivec2(0));
          // The engine's render targets store row 0 at the bottom (GL convention); WGSL textureLoad row 0 is the top.
          ivec2 coord = clamp(ivec2(vec2(uv.x, 1.0 - uv.y) * vec2(dim)), ivec2(0), maxCoord);
          float raw = texelFetch(u_sceneDepth, coord, 0).r;
          float particleZ = dot(pos - P_CAMERA_POS_SIZE_MAX.xyz, P_CAMERA_FORWARD_LOOP.xyz);
          if (sceneDepthCovered(raw)) {
            float sceneZ = sceneViewZ(raw);
            if (particleZ >= sceneZ && particleZ <= sceneZ + P_COLLISION_CFG.y) {
              float rawR = texelFetch(u_sceneDepth, min(coord + ivec2(1, 0), maxCoord), 0).r;
              float rawD = texelFetch(u_sceneDepth, max(coord - ivec2(0, 1), ivec2(0)), 0).r;
              float zR = sceneDepthCovered(rawR) ? sceneViewZ(rawR) : sceneZ;
              float zD = sceneDepthCovered(rawD) ? sceneViewZ(rawD) : sceneZ;
              vec2 invDim = vec2(1.0) / max(vec2(dim), vec2(1.0));
              vec3 pC = unprojectDepth(uv, sceneZ);
              vec3 pR = unprojectDepth(uv + vec2(invDim.x, 0.0), zR);
              vec3 pD = unprojectDepth(uv + vec2(0.0, invDim.y), zD);
              vec3 n = normalize(cross(pD - pC, pR - pC) + vec3(0.0, 1e-5, 0.0));
              if (dot(n, P_CAMERA_POS_SIZE_MAX.xyz - pC) < 0.0) n = -n;
              float vn = dot(vel, n);
              if (vn < 0.0) {
                vec3 vNorm = n * vn;
                vel = (vel - vNorm) * max(0.0, 1.0 - friction) - vNorm * bounce;
                pos = pC + n * 0.002;
                sizeRotFlags.w = 3.0;
              }
            }
          }
        }
      }` : /* glsl */ `
      if (pos.y <= P_COLLISION_CFG.z && vel.y < 0.0) {
        pos.y = P_COLLISION_CFG.z + 0.001;
        vel.y = -vel.y * bounce;
        vel.x = vel.x * max(0.0, 1.0 - friction);
        vel.z = vel.z * max(0.0, 1.0 - friction);
        sizeRotFlags.w = 3.0;
      }`;
  return /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec4 u_p[21];
${depthDecl}
#define P_DT_TIME_COUNT_SEED u_p[0]
#define P_GRAVITY_DRAG u_p[1]
#define P_CURL_PARAMS u_p[2]
#define P_COLLISION_CFG u_p[3]
#define P_EMITTER_ORIGIN u_p[4]
#define P_EMITTER_DIR_SPEED u_p[5]
#define P_RANGES u_p[6]
#define P_COLOR_START u_p[7]
#define P_COLOR_END u_p[8]
#define P_CAMERA_POS_SIZE_MAX u_p[9]
#define P_CAMERA_FORWARD_LOOP u_p[10]
#define P_VIEW_PROJ mat4(u_p[11], u_p[12], u_p[13], u_p[14])
#define P_INV_VIEW_PROJ mat4(u_p[15], u_p[16], u_p[17], u_p[18])
#define P_DEPTH_LINEARIZE u_p[19]
#define P_FRAME_INFO u_p[20]

in vec4 a_posAge;
in vec4 a_velLife;
in vec4 a_color;
in vec4 a_sizeRotFlags;

out vec4 v_posAge;
out vec4 v_velLife;
out vec4 v_color;
out vec4 v_sizeRotFlags;
out vec4 v_posSize;
out vec4 v_velStretch;
out vec4 v_instColor;
out vec4 v_rotFrameMisc;

uint pcgHash(uint state0) {
  uint state = state0 * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float rand01(uint seed) {
  return float(pcgHash(seed)) * (1.0 / 4294967296.0);
}

float latticeNoise(ivec3 c) {
  uint h = (uint(c.x) * 374761393u) ^ (uint(c.y) * 668265263u) ^ (uint(c.z) * 2147483647u);
  return rand01(h) * 2.0 - 1.0;
}

float valueNoise3D(vec3 p) {
  ivec3 i = ivec3(floor(p));
  vec3 f = fract(p);
  vec3 u = f * f * (vec3(3.0) - 2.0 * f);
  float nx00 = mix(latticeNoise(i), latticeNoise(i + ivec3(1, 0, 0)), u.x);
  float nx10 = mix(latticeNoise(i + ivec3(0, 1, 0)), latticeNoise(i + ivec3(1, 1, 0)), u.x);
  float nx01 = mix(latticeNoise(i + ivec3(0, 0, 1)), latticeNoise(i + ivec3(1, 0, 1)), u.x);
  float nx11 = mix(latticeNoise(i + ivec3(0, 1, 1)), latticeNoise(i + ivec3(1, 1, 1)), u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

vec3 curlTurbulence(vec3 p) {
  float e = 0.08;
  float inv2e = 1.0 / (2.0 * e);
  float dFxDy = (valueNoise3D(p + vec3(0.0, e, 0.0)) - valueNoise3D(p - vec3(0.0, e, 0.0))) * inv2e;
  float dFxDz = (valueNoise3D(p + vec3(0.0, 0.0, e)) - valueNoise3D(p - vec3(0.0, 0.0, e))) * inv2e;
  vec3 o1 = vec3(31.4, -47.8, 12.7);
  float dFyDx = (valueNoise3D(p + o1 + vec3(e, 0.0, 0.0)) - valueNoise3D(p + o1 - vec3(e, 0.0, 0.0))) * inv2e;
  float dFyDz = (valueNoise3D(p + o1 + vec3(0.0, 0.0, e)) - valueNoise3D(p + o1 - vec3(0.0, 0.0, e))) * inv2e;
  vec3 o2 = vec3(-23.1, 19.3, 83.2);
  float dFzDx = (valueNoise3D(p + o2 + vec3(e, 0.0, 0.0)) - valueNoise3D(p + o2 - vec3(e, 0.0, 0.0))) * inv2e;
  float dFzDy = (valueNoise3D(p + o2 + vec3(0.0, e, 0.0)) - valueNoise3D(p + o2 - vec3(0.0, e, 0.0))) * inv2e;
  return vec3(dFzDy - dFyDz, dFxDz - dFzDx, dFyDx - dFxDy);
}

void respawnParticle(uint idx, out vec4 posAge, out vec4 velLife, out vec4 color, out vec4 sizeRotFlags) {
  uint baseSeed = (idx * 1664525u) ^ uint(P_DT_TIME_COUNT_SEED.w) ^ uint(P_DT_TIME_COUNT_SEED.y * 1000.0) ^ (uint(P_FRAME_INFO.z) * 2654435761u);
  float r0 = rand01(baseSeed + 1u);
  float r1 = rand01(baseSeed + 2u);
  float r2 = rand01(baseSeed + 3u);
  float r3 = rand01(baseSeed + 4u);
  float r4 = rand01(baseSeed + 5u);
  vec3 dir = normalize(P_EMITTER_DIR_SPEED.xyz);
  vec3 up = abs(dir.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 tangent = normalize(cross(up, dir));
  vec3 bitangent = cross(dir, tangent);
  float phi = r0 * 6.2831853;
  float cosTheta = mix(1.0, cos(P_EMITTER_ORIGIN.w), r1);
  float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  vec3 emitDir = normalize(tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + dir * cosTheta);
  posAge = vec4(P_EMITTER_ORIGIN.xyz, 0.0);
  velLife = vec4(emitDir * mix(P_EMITTER_DIR_SPEED.w, P_RANGES.x, r2), mix(P_RANGES.y, P_RANGES.z, r3));
  color = P_COLOR_START;
  sizeRotFlags = vec4(mix(P_RANGES.w, P_CAMERA_POS_SIZE_MAX.w, r4), phi, (r0 - 0.5) * 6.0, 1.0);
}
${depthHelpers}
void main() {
  uint idx = uint(gl_VertexID);
  float dt = clamp(P_DT_TIME_COUNT_SEED.x, 0.0, 0.1);
  vec4 posAge = a_posAge;
  vec4 velLife = a_velLife;
  vec4 color = a_color;
  vec4 sizeRotFlags = a_sizeRotFlags;
  float age = posAge.w + dt;
  float life = max(velLife.w, 0.01);
  if (age >= life || sizeRotFlags.w < 0.5) {
    if (P_CAMERA_FORWARD_LOOP.w > 0.5) {
      respawnParticle(idx, posAge, velLife, color, sizeRotFlags);
    } else {
      sizeRotFlags.w = 0.0;
    }
  } else {
    vec3 pos = posAge.xyz;
    vec3 vel = velLife.xyz;
    vec3 curl = curlTurbulence(pos * P_CURL_PARAMS.y + vec3(0.0, P_DT_TIME_COUNT_SEED.y * 0.35, 0.0));
    vel = vel + (P_GRAVITY_DRAG.xyz + curl * P_CURL_PARAMS.x) * dt;
    vel = vel * exp(-P_GRAVITY_DRAG.w * dt);
    pos = pos + vel * dt;
    if (P_COLLISION_CFG.x > 0.5) {
      float bounce = P_CURL_PARAMS.z;
      float friction = P_CURL_PARAMS.w;${collision}
    }
    float t = clamp(age / life, 0.0, 1.0);
    posAge = vec4(pos, age);
    velLife = vec4(vel, life);
    color = mix(P_COLOR_START, P_COLOR_END, t);
    sizeRotFlags.y = sizeRotFlags.y + sizeRotFlags.z * dt;
  }
  bool alive = sizeRotFlags.w >= 0.5;
  v_posAge = posAge;
  v_velLife = velLife;
  v_color = color;
  v_sizeRotFlags = sizeRotFlags;
  // The particle program sizes quads by diameter; the system size is the quad half-extent.
  v_posSize = vec4(posAge.xyz, alive ? sizeRotFlags.x * 2.0 : 0.0);
  v_velStretch = vec4(velLife.xyz, 0.0);
  v_instColor = vec4(color.rgb, alive ? color.a : 0.0);
  v_rotFrameMisc = vec4(sizeRotFlags.y, 0.0, 1.0, 0.0);
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}
`;
}

/** TF vertex shader colliding against the scene depth texture (`u_sceneDepth`). */
export const GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL: string = vertexSource(true);
/** TF vertex shader colliding against the `groundY` plane (no depth texture this frame). */
export const GPU_PARTICLES_TF_VERTEX_GROUND_GLSL: string = vertexSource(false);
/** Fragment stage the TF program links with; never runs (RASTERIZER_DISCARD). */
export const GPU_PARTICLES_TF_FRAGMENT_GLSL: string = `#version 300 es
precision mediump float;
out vec4 o_color;
void main() { o_color = vec4(0.0); }
`;
