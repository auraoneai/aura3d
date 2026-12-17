/**
 * GD-14 / 6.4.1: subtle soft Gaussian brake-light glow / halation lobes hugging the twin rear lamps
 * (replaces long rigid floating red laser-stick trails). Paired GLSL ES 3.00 + WebGPU WGSL, 1 instanced draw.
 */
import type { AuraTransformSpec } from "@aura3d/engine";
import { WGSL_CLIP, WGSL_INSTANCE_INPUTS, wgslStage } from "../../showcase-port-shared/wgsl-twins";

export const TAIL_TRAIL_ID = "player-tail-trails";
const SEGMENTS = 10;
export const TAIL_TRAIL_CAPACITY = SEGMENTS * 2;

const TAIL_TRAIL_WGSL_VERTEX = wgslStage([WGSL_CLIP], /* wgsl */ `
struct TailTrailVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) across: f32,
  @location(1) along: f32,
  @location(2) strength: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, ${WGSL_INSTANCE_INPUTS}) -> TailTrailVarying {
  var out: TailTrailVarying;
  let m = aura.u_modelMatrix * mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let center = (m * vec4<f32>(0.0, 0.0, 0.0, 1.0)).xyz;
  let axis = a3dMat3Mul(aura.u_modelMatrix, a_instanceMatrix2.xyz);
  let width = length(a_instanceMatrix0.xyz);
  out.strength = length(a_instanceMatrix1.xyz);
  var p = center + axis * a_position.z;
  var side = cross(axis, aura.u_cameraPosition - p);
  let sideLen = length(side);
  side = select(vec3<f32>(1.0, 0.0, 0.0), side / sideLen, sideLen > 1e-5);
  p = p + side * a_position.x * width;
  out.across = a_position.x * 2.0;
  out.along = a_position.z + 0.5;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(p, 1.0));
  return out;
}`);

const TAIL_TRAIL_WGSL_FRAGMENT = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vAcross: f32, @location(1) vAlong: f32, @location(2) vStrength: f32) -> @location(0) vec4<f32> {
  let radial = vec2<f32>(vAcross, (vAlong - 0.5) * 2.0);
  let r2 = dot(radial, radial);
  let halo = exp(-r2 * 3.8) * (1.0 - smoothstep(0.45, 1.0, sqrt(r2)));
  let core = exp(-r2 * 11.0);
  let tint = mix(vec3<f32>(0.78, 0.04, 0.03), vec3<f32>(1.05, 0.16, 0.08), vec3<f32>(core * 0.65));
  let alpha = clamp(vStrength * halo * 0.42, 0.0, 0.42);
  return vec4<f32>(tint * alpha, alpha);
}`);

/** Subtle soft radial brake-light halation glow; instance y-scale carries the braking/running strength. */
export function tailTrailMaterial() {
  return {
    glsl: {
      vertex: `
out float vAcross;
out float vAlong;
out float vStrength;
void main() {
  mat4 m = modelMatrix * instanceMatrix;
  vec3 center = (m * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 axis = mat3(modelMatrix) * instanceMatrix[2].xyz;
  float width = length(instanceMatrix[0].xyz);
  vStrength = length(instanceMatrix[1].xyz);
  vec3 p = center + axis * position.z;
  vec3 side = cross(axis, cameraPosition - p);
  float sideLen = length(side);
  side = sideLen > 1e-5 ? side / sideLen : vec3(1.0, 0.0, 0.0);
  p += side * position.x * width;
  vAcross = position.x * 2.0;
  vAlong = position.z + 0.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragment: `
in float vAcross;
in float vAlong;
in float vStrength;
out vec4 outColor;
void main() {
  vec2 radial = vec2(vAcross, (vAlong - 0.5) * 2.0);
  float r2 = dot(radial, radial);
  float halo = exp(-r2 * 3.8) * (1.0 - smoothstep(0.45, 1.0, sqrt(r2)));
  float core = exp(-r2 * 11.0);
  vec3 tint = mix(vec3(0.78, 0.04, 0.03), vec3(1.05, 0.16, 0.08), core * 0.65);
  float alpha = clamp(vStrength * halo * 0.42, 0.0, 0.42);
  outColor = vec4(tint * alpha, alpha);
}`
    },
    wgsl: { vertex: TAIL_TRAIL_WGSL_VERTEX, fragment: TAIL_TRAIL_WGSL_FRAGMENT },
    uniforms: {},
    transparent: true,
    depthWrite: false,
    blending: "additive" as const,
    side: "double" as const
  };
}

interface TrailFrame {
  readonly x: number;
  readonly z: number;
  readonly time: number;
  readonly speed: number;
  readonly lampY: number;
  readonly spread: number;
  readonly enabled: boolean;
  readonly motionOk: boolean;
  readonly lowTier: boolean;
  readonly braking?: boolean;
  readonly rx: (x: number) => number;
  readonly ry: (y: number) => number;
  readonly rz: (z: number) => number;
}

export function createTailTrails() {
  return {
    /** Emits compact soft brake-light halation lobes directly at the twin rear lamps (zero floating laser sticks). */
    update(f: TrailFrame): AuraTransformSpec[] {
      if (!f.enabled || !Number.isFinite(f.time) || !Number.isFinite(f.x) || !Number.isFinite(f.z) ||
          !Number.isFinite(f.speed) || !Number.isFinite(f.lampY) || !Number.isFinite(f.spread)) {
        return [];
      }
      const brakeBoost = f.braking ? 1 : 0;
      const tierScale = f.lowTier ? 0.72 : 1;
      const strength = (0.28 + 0.56 * brakeBoost) * tierScale;
      const width = 0.34 + 0.14 * brakeBoost;
      const length = 0.24 + 0.14 * brakeBoost;
      const transforms: AuraTransformSpec[] = [];
      for (const side of [-1, 1]) {
        transforms.push({
          position: [f.rx(f.x + side * f.spread), f.ry(f.lampY), f.rz(f.z + 0.08)],
          rotation: [0, 0, 0],
          scale: [width, strength, length]
        });
      }
      return transforms;
    }
  };
}
