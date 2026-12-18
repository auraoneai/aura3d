/**
 * Aura3D 6.4.2 — 360° Orbit Automatic Isometric Near-Wall Cutaway Controller
 * with Shadow-Safe Clipping & Solid Stencil Cut-Cap Shaders (Dual GLSL ES 3.00 + WGSL).
 *
 * Keeps full wall occluders active during shadow-depth passes (`keepShadows: true`)
 * while smoothly slicing near-side walls between the orbiting camera and tracked
 * target and capping sliced cross-sections via stencil parity.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

import type { AuraMaterialSpec, AuraVec3 } from "../nodes/types.js";

export type CutawayUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface CutawayUniformSpec {
  readonly type: CutawayUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface IsometricCutawayOptions {
  /** Node name or world-space target point around which walls peel back. */
  readonly target: string | AuraVec3;
  /** Radius of the camera-to-target sightline cutaway cylinder/sphere in world units (default 2.4). */
  readonly radius?: number;
  /** Soft alpha-dither transition feather width in world units (default 0.35). */
  readonly feather?: number;
  /** Optional custom material spec for solid stencil cut caps. */
  readonly capMaterial?: AuraMaterialSpec;
  /** Solid stencil cut-cap linear RGB fallback color (default `[0.14, 0.15, 0.18]`). */
  readonly capColor?: readonly [number, number, number];
  /** Preserve clipped wall geometry during shadow passes so interior rooms never leak sunlight (default true). */
  readonly keepShadows?: boolean;
  /** World-space margin behind the target excluded from clipping so back walls remain intact (default 0.25). */
  readonly targetDepthOffset?: number;
}

export interface CutawayClipPlane {
  /** Unit normal pointing from target toward camera. */
  readonly normal: AuraVec3;
  /** Signed plane offset `dot(normal, point) - distance > 0` indicates camera-side near wall. */
  readonly distance: number;
}

export interface IsometricCutawayState {
  readonly cameraPosition: AuraVec3;
  readonly targetPosition: AuraVec3;
  readonly viewDirection: AuraVec3;
  readonly distance: number;
  readonly radius: number;
  readonly feather: number;
  readonly keepShadows: boolean;
  readonly targetDepthOffset: number;
  readonly clipPlane: CutawayClipPlane;
  readonly uniforms: Readonly<{
    readonly u_cutCameraPos: readonly [number, number, number, number];
    readonly u_cutTargetPos: readonly [number, number, number, number];
    readonly u_cutParams: readonly [number, number, number, number];
    readonly u_cutCapColor: readonly [number, number, number, number];
  }>;
}

export interface CutawayMaskEvaluation {
  /** Remaining visibility alpha in `[0, 1]` (`0` = fully cutaway, `1` = solid). */
  readonly alpha: number;
  /** `true` when the fragment is clipped in the beauty pass (`alpha < 0.5`). */
  readonly clipped: boolean;
  /** `true` when the point lies on the camera side of the target plane inside the sightline cylinder. */
  readonly inNearWallZone: boolean;
  /** Distance from the point to the camera→target sightline segment. */
  readonly radialDistance: number;
  /** Projection along the camera→target ray (`0` = camera, `1` = target). */
  readonly rayFraction: number;
}

export interface CutawayStencilDescriptor {
  readonly backFacePass: {
    readonly cullMode: "front";
    readonly stencilOpPass: "increment-wrap";
    readonly colorWrite: false;
    readonly depthWrite: false;
  };
  readonly frontFacePass: {
    readonly cullMode: "back";
    readonly stencilOpPass: "decrement-wrap";
    readonly colorWrite: false;
    readonly depthWrite: false;
  };
  readonly capFillPass: {
    readonly stencilCompare: "not-equal";
    readonly stencilReference: 0;
    readonly colorWrite: true;
    readonly depthWrite: true;
  };
}

export interface IsometricCutawayShaderBundle {
  readonly id: "isometric-cutaway";
  readonly wallShader: {
    readonly glsl: { readonly vertex: string; readonly fragment: string };
    readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
    readonly wgsl: { readonly vertex: string; readonly fragment: string };
    readonly uniforms: Readonly<Record<string, CutawayUniformSpec>>;
  };
  readonly capShader: {
    readonly glsl: { readonly vertex: string; readonly fragment: string };
    readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
    readonly wgsl: { readonly vertex: string; readonly fragment: string };
    readonly uniforms: Readonly<Record<string, CutawayUniformSpec>>;
  };
  readonly stencilState: CutawayStencilDescriptor;
  readonly keepShadows: boolean;
}

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

function assertVec3(v: AuraVec3, name: string): AuraVec3 {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${name} must be a finite 3-element tuple.`);
  }
  return [v[0], v[1], v[2]];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const span = e1 - e0;
  if (Math.abs(span) < 1e-8) return x >= e1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / span));
  return t * t * (3 - 2 * t);
}

/**
 * Exact CPU evaluation of the camera-to-target cutaway cylinder + target-sphere
 * mask matching the dual GLSL / WGSL near-wall shader.
 */
export function evaluateCutawayMask(
  worldPoint: AuraVec3,
  state: IsometricCutawayState,
  isShadowPass = false
): CutawayMaskEvaluation {
  const p = assertVec3(worldPoint, "worldPoint");
  const cam = state.cameraPosition;
  const tgt = state.targetPosition;

  const segX = tgt[0] - cam[0];
  const segY = tgt[1] - cam[1];
  const segZ = tgt[2] - cam[2];
  const segLenSq = Math.max(1e-8, segX * segX + segY * segY + segZ * segZ);
  const segLen = Math.sqrt(segLenSq);

  const px = p[0] - cam[0];
  const py = p[1] - cam[1];
  const pz = p[2] - cam[2];

  const rayFraction = (px * segX + py * segY + pz * segZ) / segLenSq;
  const clampedT = Math.max(0, Math.min(1, rayFraction));
  const closestX = cam[0] + segX * clampedT;
  const closestY = cam[1] + segY * clampedT;
  const closestZ = cam[2] + segZ * clampedT;
  const radialDistance = Math.hypot(p[0] - closestX, p[1] - closestY, p[2] - closestZ);

  // Stop clipping slightly in front of target so back walls and floors behind the player remain solid
  const maxFrac = Math.max(0.05, 1 - state.targetDepthOffset / segLen);
  const inFrontOfTarget = rayFraction > 0.0 && rayFraction < maxFrac;
  const inNearWallZone = inFrontOfTarget && radialDistance < state.radius;

  if (isShadowPass && state.keepShadows) {
    return { alpha: 1, clipped: false, inNearWallZone, radialDistance, rayFraction };
  }

  if (!inFrontOfTarget) {
    return { alpha: 1, clipped: false, inNearWallZone: false, radialDistance, rayFraction };
  }

  const radialMask = smoothstep(Math.max(0, state.radius - state.feather), state.radius + state.feather, radialDistance);
  const depthFade = smoothstep(maxFrac - state.feather / segLen, maxFrac, rayFraction);
  const alpha = Math.max(radialMask, depthFade);
  return {
    alpha,
    clipped: alpha < 0.5,
    inNearWallZone,
    radialDistance,
    rayFraction
  };
}

export class IsometricCutawayController {
  readonly targetRef: string | AuraVec3;
  readonly radius: number;
  readonly feather: number;
  readonly keepShadows: boolean;
  readonly targetDepthOffset: number;
  readonly capColor: readonly [number, number, number];
  readonly capMaterial?: AuraMaterialSpec;
  private lastState: IsometricCutawayState | null = null;

  constructor(options: IsometricCutawayOptions) {
    if (!options || options.target === undefined) {
      throw new RangeError("IsometricCutawayController requires a target node name or world position.");
    }
    if (typeof options.target !== "string") {
      assertVec3(options.target, "target");
    } else if (options.target.trim().length === 0) {
      throw new RangeError("IsometricCutawayController: target node name must be non-empty.");
    }

    const radius = options.radius ?? 2.4;
    const feather = options.feather ?? 0.35;
    const targetDepthOffset = options.targetDepthOffset ?? 0.25;
    assertFinite(radius, "radius");
    assertFinite(feather, "feather");
    assertFinite(targetDepthOffset, "targetDepthOffset");
    if (radius <= 0) throw new RangeError(`IsometricCutawayController: radius must be > 0 (got ${radius}).`);
    if (feather < 0) throw new RangeError(`IsometricCutawayController: feather must be >= 0 (got ${feather}).`);
    if (targetDepthOffset < 0) throw new RangeError("IsometricCutawayController: targetDepthOffset must be >= 0.");

    this.targetRef = typeof options.target === "string" ? options.target : [...options.target];
    this.radius = radius;
    this.feather = feather;
    this.keepShadows = options.keepShadows ?? true;
    this.targetDepthOffset = targetDepthOffset;
    this.capColor = options.capColor
      ? Object.freeze([options.capColor[0], options.capColor[1], options.capColor[2]] as const)
      : Object.freeze([0.14, 0.15, 0.18] as const);
    this.capMaterial = options.capMaterial;
  }

  /**
   * Recomputes the 360° orbit camera-to-target cutaway cylinder, clip plane, and
   * GPU uniforms for the current camera and target world positions.
   */
  update(cameraPosition: AuraVec3, resolvedTargetPosition?: AuraVec3): IsometricCutawayState {
    const cam = assertVec3(cameraPosition, "cameraPosition");
    const tgt = resolvedTargetPosition
      ? assertVec3(resolvedTargetPosition, "resolvedTargetPosition")
      : typeof this.targetRef === "string"
        ? ([0, 0, 0] as AuraVec3)
        : this.targetRef;

    const dx = cam[0] - tgt[0];
    const dy = cam[1] - tgt[1];
    const dz = cam[2] - tgt[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1e-6) {
      throw new RangeError("IsometricCutawayController.update: cameraPosition and targetPosition must not coincide.");
    }
    const nx = dx / dist;
    const ny = dy / dist;
    const nz = dz / dist;
    const planePointX = tgt[0] + nx * this.targetDepthOffset;
    const planePointY = tgt[1] + ny * this.targetDepthOffset;
    const planePointZ = tgt[2] + nz * this.targetDepthOffset;
    const planeDist = nx * planePointX + ny * planePointY + nz * planePointZ;

    const state: IsometricCutawayState = Object.freeze({
      cameraPosition: cam,
      targetPosition: tgt,
      viewDirection: Object.freeze([-nx, -ny, -nz] as const),
      distance: dist,
      radius: this.radius,
      feather: this.feather,
      keepShadows: this.keepShadows,
      targetDepthOffset: this.targetDepthOffset,
      clipPlane: Object.freeze({
        normal: Object.freeze([nx, ny, nz] as const),
        distance: planeDist
      }),
      uniforms: Object.freeze({
        u_cutCameraPos: Object.freeze([cam[0], cam[1], cam[2], dist] as const),
        u_cutTargetPos: Object.freeze([tgt[0], tgt[1], tgt[2], this.targetDepthOffset] as const),
        u_cutParams: Object.freeze([this.radius, this.feather, this.keepShadows ? 1.0 : 0.0, 0.0] as const),
        u_cutCapColor: Object.freeze([this.capColor[0], this.capColor[1], this.capColor[2], 1.0] as const)
      })
    });
    this.lastState = state;
    return state;
  }

  evaluatePoint(worldPoint: AuraVec3, isShadowPass = false): CutawayMaskEvaluation {
    if (!this.lastState) {
      throw new RangeError("IsometricCutawayController.evaluatePoint called before update().");
    }
    return evaluateCutawayMask(worldPoint, this.lastState, isShadowPass);
  }

  getState(): IsometricCutawayState | null {
    return this.lastState;
  }
}

function uniformTypeToGlsl(type: CutawayUniformType): string {
  switch (type) {
    case "f32": return "float";
    case "i32": return "int";
    case "u32": return "uint";
    case "bool": return "bool";
    case "vec2": return "vec2";
    case "vec3": return "vec3";
    case "vec4": return "vec4";
  }
}

function wrapStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, CutawayUniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, u]) => `uniform ${uniformTypeToGlsl(u.type)} ${name};`)
    .join("\n");
  return Object.freeze({
    vertex: `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${glsl.vertex}`,
    fragment: `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${glsl.fragment}`
  });
}

const CUTAWAY_VERT_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const CUTAWAY_VERT_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct CutawayVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> CutawayVertOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: CutawayVertOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const CUTAWAY_WALL_FRAG_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec3 cam = u_cutCameraPos.xyz;
  vec3 tgt = u_cutTargetPos.xyz;
  float depthOff = u_cutTargetPos.w;
  float radius = u_cutParams.x;
  float feather = u_cutParams.y;
  float keepShadows = u_cutParams.z;
  float isShadowPass = u_cutParams.w;

  if (isShadowPass < 0.5 || keepShadows < 0.5) {
    vec3 seg = tgt - cam;
    float segLen = max(length(seg), 1e-4);
    float frac = dot(vWorldPos - cam, seg) / (segLen * segLen);
    float maxFrac = max(0.05, 1.0 - depthOff / segLen);
    if (frac > 0.0 && frac < maxFrac) {
      vec3 closest = cam + seg * clamp(frac, 0.0, 1.0);
      float radial = length(vWorldPos - closest);
      float radialMask = smoothstep(max(0.0, radius - feather), radius + feather, radial);
      float depthFade = smoothstep(maxFrac - feather / segLen, maxFrac, frac);
      float alpha = max(radialMask, depthFade);
      if (alpha < 0.5) discard;
    }
  }

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(vec3(0.45, 0.82, 0.36));
  float ndotl = max(dot(N, L), 0.0);
  vec3 wallCol = u_cutWallColor.rgb * (0.32 + 0.68 * ndotl);
  outColor = vec4(wallCol, 1.0);
}
`;

const CUTAWAY_WALL_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct CutawayVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@fragment fn fs_main(input: CutawayVertOut) -> @location(0) vec4<f32> {
  let cam = aura.u_cutCameraPos.xyz;
  let tgt = aura.u_cutTargetPos.xyz;
  let depthOff = aura.u_cutTargetPos.w;
  let radius = aura.u_cutParams.x;
  let feather = aura.u_cutParams.y;
  let keepShadows = aura.u_cutParams.z;
  let isShadowPass = aura.u_cutParams.w;

  if (isShadowPass < 0.5 || keepShadows < 0.5) {
    let seg = tgt - cam;
    let segLen = max(length(seg), 1e-4);
    let frac = dot(input.vWorldPos - cam, seg) / (segLen * segLen);
    let maxFrac = max(0.05, 1.0 - depthOff / segLen);
    if (frac > 0.0 && frac < maxFrac) {
      let closest = cam + seg * clamp(frac, 0.0, 1.0);
      let radial = length(input.vWorldPos - closest);
      let radialMask = smoothstep(max(0.0, radius - feather), radius + feather, radial);
      let depthFade = smoothstep(maxFrac - feather / segLen, maxFrac, frac);
      let alpha = max(radialMask, depthFade);
      if (alpha < 0.5) {
        discard;
      }
    }
  }

  let N = normalize(input.vWorldNormal);
  let L = normalize(vec3<f32>(0.45, 0.82, 0.36));
  let ndotl = max(dot(N, L), 0.0);
  let wallCol = aura.u_cutWallColor.rgb * (0.32 + 0.68 * ndotl);
  return vec4<f32>(wallCol, 1.0);
}
`;

const CUTAWAY_CAP_FRAG_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

void main() {
  // Architectural diagonal cross-hatch on solid stencil cut-cap plane
  float hatch = smoothstep(0.42, 0.58, abs(sin((vWorldPos.x + vWorldPos.z + vWorldPos.y) * 18.0)));
  vec3 col = mix(u_cutCapColor.rgb * 0.86, u_cutCapColor.rgb * 1.12, hatch * 0.35);
  outColor = vec4(col, 1.0);
}
`;

const CUTAWAY_CAP_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct CutawayVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@fragment fn fs_main(input: CutawayVertOut) -> @location(0) vec4<f32> {
  let hatch = smoothstep(0.42, 0.58, abs(sin((input.vWorldPos.x + input.vWorldPos.z + input.vWorldPos.y) * 18.0)));
  let col = mix(aura.u_cutCapColor.rgb * 0.86, aura.u_cutCapColor.rgb * 1.12, hatch * 0.35);
  return vec4<f32>(col, 1.0);
}
`;

/** Builds the dual GLSL ES 3.00 + WGSL wall-cutaway and solid stencil-cap shader bundle. */
export function createIsometricCutawayShaderSpec(options: {
  readonly radius?: number;
  readonly feather?: number;
  readonly keepShadows?: boolean;
  readonly wallColor?: readonly [number, number, number];
  readonly capColor?: readonly [number, number, number];
} = {}): IsometricCutawayShaderBundle {
  const radius = options.radius ?? 2.4;
  const feather = options.feather ?? 0.35;
  assertFinite(radius, "radius");
  assertFinite(feather, "feather");
  if (radius <= 0) throw new RangeError("createIsometricCutawayShaderSpec: radius must be > 0.");
  if (feather < 0) throw new RangeError("createIsometricCutawayShaderSpec: feather must be >= 0.");
  const keepShadows = options.keepShadows ?? true;
  const wallColor = options.wallColor ?? [0.76, 0.74, 0.70];
  const capColor = options.capColor ?? [0.14, 0.15, 0.18];

  const wallUniforms: Readonly<Record<string, CutawayUniformSpec>> = Object.freeze({
    u_cutCameraPos: Object.freeze({ type: "vec4", value: [8, 8, 8, 13.856] }),
    u_cutTargetPos: Object.freeze({ type: "vec4", value: [0, 0, 0, 0.25] }),
    u_cutParams: Object.freeze({ type: "vec4", value: [radius, feather, keepShadows ? 1.0 : 0.0, 0.0] }),
    u_cutWallColor: Object.freeze({ type: "vec4", value: [wallColor[0], wallColor[1], wallColor[2], 1.0] })
  });

  const capUniforms: Readonly<Record<string, CutawayUniformSpec>> = Object.freeze({
    u_cutCapColor: Object.freeze({ type: "vec4", value: [capColor[0], capColor[1], capColor[2], 1.0] })
  });

  const wallGlsl = Object.freeze({ vertex: CUTAWAY_VERT_GLSL, fragment: CUTAWAY_WALL_FRAG_GLSL });
  const capGlsl = Object.freeze({ vertex: CUTAWAY_VERT_GLSL, fragment: CUTAWAY_CAP_FRAG_GLSL });

  return Object.freeze({
    id: "isometric-cutaway",
    wallShader: Object.freeze({
      glsl: wallGlsl,
      standaloneGlsl: wrapStandaloneGlsl(wallGlsl, wallUniforms),
      wgsl: Object.freeze({ vertex: CUTAWAY_VERT_WGSL, fragment: CUTAWAY_WALL_FRAG_WGSL }),
      uniforms: wallUniforms
    }),
    capShader: Object.freeze({
      glsl: capGlsl,
      standaloneGlsl: wrapStandaloneGlsl(capGlsl, capUniforms),
      wgsl: Object.freeze({ vertex: CUTAWAY_VERT_WGSL, fragment: CUTAWAY_CAP_FRAG_WGSL }),
      uniforms: capUniforms
    }),
    stencilState: Object.freeze({
      backFacePass: Object.freeze({ cullMode: "front", stencilOpPass: "increment-wrap", colorWrite: false, depthWrite: false }),
      frontFacePass: Object.freeze({ cullMode: "back", stencilOpPass: "decrement-wrap", colorWrite: false, depthWrite: false }),
      capFillPass: Object.freeze({ stencilCompare: "not-equal", stencilReference: 0, colorWrite: true, depthWrite: true })
    }),
    keepShadows
  });
}
