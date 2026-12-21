/**
 * Scene-integrated WebGPU compute kernel for `effects.gpuParticles` (`GpuComputeParticleRunner`).
 *
 * One dispatch per frame advances every slot of the `GpuComputeParticleSystem` storage buffer with the same
 * simulation as `GPU_PARTICLES_COMPUTE_WGSL` (gravity, divergence-free curl turbulence, exponential drag,
 * looping respawn, start→end colour ramp, spin) and, in the same invocation, writes that slot's 16-float §6.2.1
 * particle instance (a_posSize with size = diameter, a_velStretch, a_color, a_rotFrameMisc) into a renderer-owned
 * vertex buffer the particle pass draws directly. Dead slots write size 0 and alpha 0. There is no CPU readback.
 *
 * Collision: the depth variant reads this frame's opaque depth copy (`aura.scene.depth.copy`; the particle pass
 * dispatches depth-colliding systems in the `after-opaque` phase, after the copy is written) as
 * a `texture_depth_2d`, linearizes it with the `sceneDepthLinearizeUniform` convention (`[near, far, ortho, mode]`,
 * mode 0 standard, 1 reversed, 2 logarithmic — the same as the particle program's `a3dSceneViewZ`), and bounces
 * particles off the reconstructed surface normal. The ground variant (no depth copy available) bounces off the
 * `groundY` plane instead.
 */

const PARTICLE_STRUCTS = /* wgsl */ `
struct GpuParticle {
  posAge: vec4<f32>,
  velLife: vec4<f32>,
  color: vec4<f32>,
  sizeRotFlags: vec4<f32>,
};

struct ParticleInstance {
  posSize: vec4<f32>,
  velStretch: vec4<f32>,
  color: vec4<f32>,
  rotFrameMisc: vec4<f32>,
};

struct SceneParticleParams {
  dtTimeCountSeed: vec4<f32>,
  gravityDrag: vec4<f32>,
  curlParams: vec4<f32>,
  collisionCfg: vec4<f32>,
  emitterOrigin: vec4<f32>,
  emitterDirSpeed: vec4<f32>,
  ranges: vec4<f32>,
  colorStart: vec4<f32>,
  colorEnd: vec4<f32>,
  cameraPosSizeMax: vec4<f32>,
  cameraForwardLoop: vec4<f32>,
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  depthLinearize: vec4<f32>,
  frameInfo: vec4<f32>,
};
`;

const NOISE_AND_SPAWN = /* wgsl */ `
fn pcgHash(input: u32) -> u32 {
  let state = input * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn rand01(seed: u32) -> f32 {
  return f32(pcgHash(seed)) * (1.0 / 4294967296.0);
}

fn latticeNoise(c: vec3<i32>) -> f32 {
  let h = u32(c.x * 374761393) ^ u32(c.y * 668265263) ^ u32(c.z * 2147483647);
  return rand01(h) * 2.0 - 1.0;
}

fn valueNoise3D(p: vec3<f32>) -> f32 {
  let i = vec3<i32>(floor(p));
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let nx00 = mix(latticeNoise(i), latticeNoise(i + vec3<i32>(1, 0, 0)), u.x);
  let nx10 = mix(latticeNoise(i + vec3<i32>(0, 1, 0)), latticeNoise(i + vec3<i32>(1, 1, 0)), u.x);
  let nx01 = mix(latticeNoise(i + vec3<i32>(0, 0, 1)), latticeNoise(i + vec3<i32>(1, 0, 1)), u.x);
  let nx11 = mix(latticeNoise(i + vec3<i32>(0, 1, 1)), latticeNoise(i + vec3<i32>(1, 1, 1)), u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn curlTurbulence(p: vec3<f32>) -> vec3<f32> {
  let e = 0.08;
  let inv2e = 1.0 / (2.0 * e);
  let dFxDy = (valueNoise3D(p + vec3<f32>(0.0, e, 0.0)) - valueNoise3D(p - vec3<f32>(0.0, e, 0.0))) * inv2e;
  let dFxDz = (valueNoise3D(p + vec3<f32>(0.0, 0.0, e)) - valueNoise3D(p - vec3<f32>(0.0, 0.0, e))) * inv2e;
  let o1 = vec3<f32>(31.4, -47.8, 12.7);
  let dFyDx = (valueNoise3D(p + o1 + vec3<f32>(e, 0.0, 0.0)) - valueNoise3D(p + o1 - vec3<f32>(e, 0.0, 0.0))) * inv2e;
  let dFyDz = (valueNoise3D(p + o1 + vec3<f32>(0.0, 0.0, e)) - valueNoise3D(p + o1 - vec3<f32>(0.0, 0.0, e))) * inv2e;
  let o2 = vec3<f32>(-23.1, 19.3, 83.2);
  let dFzDx = (valueNoise3D(p + o2 + vec3<f32>(e, 0.0, 0.0)) - valueNoise3D(p + o2 - vec3<f32>(e, 0.0, 0.0))) * inv2e;
  let dFzDy = (valueNoise3D(p + o2 + vec3<f32>(0.0, e, 0.0)) - valueNoise3D(p + o2 - vec3<f32>(0.0, e, 0.0))) * inv2e;
  return vec3<f32>(dFzDy - dFyDz, dFxDz - dFzDx, dFyDx - dFxDy);
}

fn respawnParticle(idx: u32) -> GpuParticle {
  let baseSeed = (idx * 1664525u) ^ u32(params.dtTimeCountSeed.w) ^ u32(params.dtTimeCountSeed.y * 1000.0) ^ (u32(params.frameInfo.z) * 2654435761u);
  let r0 = rand01(baseSeed + 1u);
  let r1 = rand01(baseSeed + 2u);
  let r2 = rand01(baseSeed + 3u);
  let r3 = rand01(baseSeed + 4u);
  let r4 = rand01(baseSeed + 5u);
  let dir = normalize(params.emitterDirSpeed.xyz);
  let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(dir.y) > 0.92);
  let tangent = normalize(cross(up, dir));
  let bitangent = cross(dir, tangent);
  let phi = r0 * 6.2831853;
  let cosTheta = mix(1.0, cos(params.emitterOrigin.w), r1);
  let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  let emitDir = normalize(tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + dir * cosTheta);
  var p: GpuParticle;
  p.posAge = vec4<f32>(params.emitterOrigin.xyz, 0.0);
  p.velLife = vec4<f32>(emitDir * mix(params.emitterDirSpeed.w, params.ranges.x, r2), mix(params.ranges.y, params.ranges.z, r3));
  p.color = params.colorStart;
  p.sizeRotFlags = vec4<f32>(mix(params.ranges.w, params.cameraPosSizeMax.w, r4), phi, (r0 - 0.5) * 6.0, 1.0);
  return p;
}

fn writeInstance(idx: u32, p: GpuParticle) {
  var inst: ParticleInstance;
  let alive = p.sizeRotFlags.w >= 0.5;
  // The particle program sizes quads by diameter; the system size is the quad half-extent.
  inst.posSize = vec4<f32>(p.posAge.xyz, select(0.0, p.sizeRotFlags.x * 2.0, alive));
  inst.velStretch = vec4<f32>(p.velLife.xyz, 0.0);
  inst.color = vec4<f32>(p.color.rgb, select(0.0, p.color.a, alive));
  inst.rotFrameMisc = vec4<f32>(p.sizeRotFlags.y, 0.0, 1.0, 0.0);
  instances[idx] = inst;
}
`;

const DEPTH_HELPERS = /* wgsl */ `
fn sceneViewZ(depth0: f32) -> f32 {
  let lin = params.depthLinearize;
  if (lin.w == 2.0) { return lin.x * pow(lin.y / lin.x, depth0); }
  var depth = depth0;
  if (lin.w > 0.5) { depth = 1.0 - depth; }
  if (lin.z > 0.5) { return mix(lin.x, lin.y, depth); }
  return lin.x * lin.y / max(lin.y - depth * (lin.y - lin.x), 1e-4);
}

fn sceneDepthCovered(depth0: f32) -> bool {
  // Cleared depth (far plane) is "no surface": 1 under standard/log, 0 under reversed Z.
  let standardCovered = (depth0 < 0.999999);
  let reversedCovered = (depth0 > 0.000001);
  return select(standardCovered, reversedCovered, params.depthLinearize.w == 1.0);
}

fn unprojectDepth(uv: vec2<f32>, viewZ: f32) -> vec3<f32> {
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let clip = params.invViewProj * vec4<f32>(ndc, 0.5, 1.0);
  let worldRayPt = clip.xyz / select(clip.w, 1e-5, abs(clip.w) < 1e-5);
  let camPos = params.cameraPosSizeMax.xyz;
  let rayDir = normalize(worldRayPt - camPos);
  let cosTheta = max(0.15, dot(rayDir, params.cameraForwardLoop.xyz));
  return camPos + rayDir * (viewZ / cosTheta);
}
`;

function kernelBody(depth: boolean): string {
  const collision = depth ? /* wgsl */ `
    let clip = params.viewProj * vec4<f32>(pos, 1.0);
    if (clip.w > 1e-4) {
      let ndc = clip.xy / clip.w;
      let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
      if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
        let dim = vec2<i32>(textureDimensions(u_sceneDepth, 0));
        let maxCoord = max(dim - vec2<i32>(1), vec2<i32>(0));
        let coord = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), maxCoord);
        let raw = textureLoad(u_sceneDepth, coord, 0);
        let particleZ = dot(pos - params.cameraPosSizeMax.xyz, params.cameraForwardLoop.xyz);
        if (sceneDepthCovered(raw)) {
          let sceneZ = sceneViewZ(raw);
          if (particleZ >= sceneZ && particleZ <= sceneZ + params.collisionCfg.y) {
            let rawR = textureLoad(u_sceneDepth, min(coord + vec2<i32>(1, 0), maxCoord), 0);
            let rawD = textureLoad(u_sceneDepth, min(coord + vec2<i32>(0, 1), maxCoord), 0);
            let zR = select(sceneZ, sceneViewZ(rawR), sceneDepthCovered(rawR));
            let zD = select(sceneZ, sceneViewZ(rawD), sceneDepthCovered(rawD));
            let invDim = vec2<f32>(1.0) / max(vec2<f32>(dim), vec2<f32>(1.0));
            let pC = unprojectDepth(uv, sceneZ);
            let pR = unprojectDepth(uv + vec2<f32>(invDim.x, 0.0), zR);
            let pD = unprojectDepth(uv + vec2<f32>(0.0, invDim.y), zD);
            var n = normalize(cross(pD - pC, pR - pC) + vec3<f32>(0.0, 1e-5, 0.0));
            if (dot(n, params.cameraPosSizeMax.xyz - pC) < 0.0) { n = -n; }
            let vn = dot(vel, n);
            if (vn < 0.0) {
              let vNorm = n * vn;
              vel = (vel - vNorm) * max(0.0, 1.0 - friction) - vNorm * bounce;
              pos = pC + n * 0.002;
              p.sizeRotFlags.w = 3.0;
            }
          }
        }
      }
    }` : /* wgsl */ `
    if (pos.y <= params.collisionCfg.z && vel.y < 0.0) {
      pos.y = params.collisionCfg.z + 0.001;
      vel.y = -vel.y * bounce;
      vel.x = vel.x * max(0.0, 1.0 - friction);
      vel.z = vel.z * max(0.0, 1.0 - friction);
      p.sizeRotFlags.w = 3.0;
    }`;
  return /* wgsl */ `
@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let count = u32(params.dtTimeCountSeed.z);
  if (idx >= count) { return; }
  let dt = clamp(params.dtTimeCountSeed.x, 0.0, 0.1);
  var p = particles[idx];
  let age = p.posAge.w + dt;
  let life = max(p.velLife.w, 0.01);
  if (age >= life || p.sizeRotFlags.w < 0.5) {
    if (params.cameraForwardLoop.w > 0.5) {
      p = respawnParticle(idx);
    } else {
      p.sizeRotFlags.w = 0.0;
    }
    particles[idx] = p;
    writeInstance(idx, p);
    return;
  }
  var pos = p.posAge.xyz;
  var vel = p.velLife.xyz;
  let curl = curlTurbulence(pos * params.curlParams.y + vec3<f32>(0.0, params.dtTimeCountSeed.y * 0.35, 0.0));
  vel = vel + (params.gravityDrag.xyz + curl * params.curlParams.x) * dt;
  vel = vel * exp(-params.gravityDrag.w * dt);
  pos = pos + vel * dt;
  if (params.collisionCfg.x > 0.5) {
    let bounce = params.curlParams.z;
    let friction = params.curlParams.w;${collision}
  }
  let t = clamp(age / life, 0.0, 1.0);
  p.posAge = vec4<f32>(pos, age);
  p.velLife = vec4<f32>(vel, life);
  p.color = mix(params.colorStart, params.colorEnd, t);
  p.sizeRotFlags.y = p.sizeRotFlags.y + p.sizeRotFlags.z * dt;
  particles[idx] = p;
  writeInstance(idx, p);
}
`;
}

function sceneKernel(depth: boolean): string {
  return `${PARTICLE_STRUCTS}
@group(0) @binding(0) var<uniform> params: SceneParticleParams;
@group(0) @binding(1) var<storage, read_write> particles: array<GpuParticle>;
@group(0) @binding(2) var<storage, read_write> instances: array<ParticleInstance>;
${depth ? "@group(0) @binding(3) var u_sceneDepth: texture_depth_2d;\n" : ""}${NOISE_AND_SPAWN}${depth ? DEPTH_HELPERS : ""}${kernelBody(depth)}`;
}

/** Scene kernel colliding against the renderer depth copy (bindings 0 params, 1 particles, 2 instances, 3 depth). */
export const GPU_PARTICLES_SCENE_COMPUTE_WGSL: string = sceneKernel(true);
/** Scene kernel colliding against the `groundY` plane when no depth copy exists (bindings 0, 1, 2). */
export const GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL: string = sceneKernel(false);
/** Floats in the `SceneParticleParams` uniform (11 vec4 + 2 mat4 + 2 vec4). */
export const GPU_PARTICLES_SCENE_PARAM_FLOATS = 84;
