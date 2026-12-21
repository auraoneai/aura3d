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

import { GPU_PARTICLES_TF_VERTEX_TEMPLATE } from "./shaders/GpuParticleTransformFeedback.glsl";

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
  return GPU_PARTICLES_TF_VERTEX_TEMPLATE(depthDecl, depthHelpers, collision);
}

/** TF vertex shader colliding against the scene depth texture (`u_sceneDepth`). */
export const GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL: string = vertexSource(true);
/** TF vertex shader colliding against the `groundY` plane (no depth texture this frame). */
export const GPU_PARTICLES_TF_VERTEX_GROUND_GLSL: string = vertexSource(false);
export { GPU_PARTICLES_TF_FRAGMENT_GLSL } from "./shaders/GpuParticleTransformFeedback.glsl";
