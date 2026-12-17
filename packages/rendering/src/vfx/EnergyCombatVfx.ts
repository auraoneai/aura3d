/**
 * Aura3D 6.4.0 — Signature Energy & Combat VFX Suite (Dual GLSL ES 3.00 + WebGPU WGSL):
 * 1. Depth-Intersection Hex / Grid / Plasma Force Field (`ForceFieldEffect`) with `.hit()` ripple queue
 * 2. Noise / Vertical / Sphere Burn & Teleport Dissolve (`DissolveMaterialSpec`)
 * 3. Anti-Aliased Barycentric Blueprint Wireframe (`BlueprintWireframeSpec`)
 * 4. Camera-Facing Volumetric Laser Beam (`VolumetricLaserEffect`) with hit-spark endpoint
 * 5. Refractive Shockwave Ring (`ShockwaveEffect`)
 *
 * Zero top-level side effects; zero Three.js dependencies.
 */

export type EnergyVfxVec3 = readonly [number, number, number];
export type EnergyVfxUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface EnergyVfxUniformSpec {
  readonly type: EnergyVfxUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface EnergyVfxMaterialShaderSpec {
  readonly id:
    | "force-field"
    | "dissolve"
    | "blueprint-wireframe"
    | "volumetric-laser"
    | "shockwave-ring";
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, EnergyVfxUniformSpec>>;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly blending: "normal" | "additive";
  readonly side: "front" | "back" | "double";
  readonly metadata: Readonly<Record<string, unknown>>;
}

function assertFinite(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`EnergyCombatVfx: ${name} must be a finite number.`);
  }
  return value;
}

function assertInRange(value: number, min: number, max: number, name: string): number {
  assertFinite(value, name);
  if (value < min || value > max) {
    throw new RangeError(`EnergyCombatVfx: ${name} must be within [${min}, ${max}], got ${value}.`);
  }
  return value;
}

function assertTuple3(v: EnergyVfxVec3, name: string): EnergyVfxVec3 {
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`EnergyCombatVfx: ${name} must be a 3-element tuple.`);
  }
  return Object.freeze([
    assertFinite(v[0], `${name}[0]`),
    assertFinite(v[1], `${name}[1]`),
    assertFinite(v[2], `${name}[2]`)
  ] as const);
}

const GLSL_TYPE_NAME: Readonly<Record<EnergyVfxUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4"
});

function buildStandaloneGlslStages(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, EnergyVfxUniformSpec>>,
  extraVertexInputs = ""
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${GLSL_TYPE_NAME[spec.type]} ${name};`)
    .join("\n");
  const common = `uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
`;
  const vertex = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
${extraVertexInputs}${common}${glsl.vertex}`;

  const fragment = `#version 300 es
precision highp float;
precision highp int;
${common}${glsl.fragment}`;

  return Object.freeze({ vertex, fragment });
}

const WGSL_RASTER_PRELUDE = /* wgsl */ `override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
`;

/* ========================================================================= */
/* 1. Depth-Intersection Hex / Grid / Plasma Force Field + .hit() Ripples    */
/* ========================================================================= */

export type ForceFieldPattern = "hex" | "grid" | "plasma";

export const FORCE_FIELD_MAX_HITS = 8;

export interface ForceFieldOptions {
  /** Shield radius in metres (default 2.0). */
  readonly radius?: number;
  /** Lattice pattern: `"hex" | "grid" | "plasma"` (default `"hex"`). */
  readonly pattern?: ForceFieldPattern;
  /** Linear RGB shield colour (default `[0.16, 0.78, 1.0]`). */
  readonly color?: EnergyVfxVec3;
  /** Enable soft scene-depth intersection seam glow (default true). */
  readonly depthIntersect?: boolean;
  /** Depth intersection seam width in metres (default 0.35). */
  readonly depthIntersectWidth?: number;
  /** Fresnel grazing rim exponent (default 2.8). */
  readonly fresnelPower?: number;
  /** Pattern lattice frequency (default 14.0). */
  readonly patternScale?: number;
  /** Shield opacity multiplier (default 0.85). */
  readonly opacity?: number;
  /** Ripple expansion speed in m/s (default 5.5). */
  readonly rippleSpeed?: number;
  /** Ripple lifetime in seconds (default 0.75). */
  readonly rippleDuration?: number;
  /** Ripple ring band thickness in metres (default 0.38). */
  readonly rippleWidth?: number;
}

export interface ForceFieldHitRipple {
  readonly id: number;
  readonly origin: EnergyVfxVec3;
  readonly strength: number;
  readonly age: number;
  readonly duration: number;
  readonly radius: number;
  readonly maxRadius: number;
  readonly ringWidth: number;
}

const FORCE_FIELD_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
out float vViewDepth;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 viewPos = viewMatrix * world;
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = position;
  vUv = uv;
  vViewDepth = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
`;

const FORCE_FIELD_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
in float vViewDepth;
out vec4 outColor;

float ffHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float ffNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(ffHash21(i), ffHash21(i + vec2(1.0, 0.0)), u.x),
    mix(ffHash21(i + vec2(0.0, 1.0)), ffHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float ffHexEdge(vec2 p) {
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  float edgeDist = 0.5 - max(dot(abs(gv), normalize(r)), abs(gv.x));
  return 1.0 - smoothstep(0.02, 0.09, edgeDist);
}

float ffEvalRipple(vec3 wp, vec4 originRadius, vec4 params) {
  if (params.w < 0.5) return 0.0;
  float d = length(wp - originRadius.xyz);
  float band = exp(-pow((d - originRadius.w) / max(params.z, 0.04), 2.0));
  float fade = clamp(1.0 - params.y, 0.0, 1.0);
  float wave = 0.5 + 0.5 * sin((d - originRadius.w) * 18.0 - uTime * 14.0);
  return band * fade * params.x * (0.65 + 0.35 * wave);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, max(u_ffParams0.z, 0.5));

  vec2 pUv = vUv * u_ffParams0.w;
  float patternCode = u_ffParams0.y;
  float patternVal = 0.0;
  if (patternCode < 0.5) {
    patternVal = ffHexEdge(pUv);
  } else if (patternCode < 1.5) {
    vec2 g = abs(fract(pUv - 0.5) - 0.5) / max(fwidth(pUv), vec2(0.002));
    float line = 1.0 - min(min(g.x, g.y), 1.0);
    patternVal = line;
  } else {
    float n1 = ffNoise2(pUv * 0.55 + vec2(uTime * 0.45, -uTime * 0.3));
    float n2 = ffNoise2(pUv * 1.15 - vec2(uTime * 0.65, uTime * 0.4));
    patternVal = smoothstep(0.32, 0.78, sin((n1 + n2) * 5.2 + uTime * 2.1) * 0.5 + 0.5);
  }

  float rippleSum = 0.0;
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin0, u_hitParam0);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin1, u_hitParam1);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin2, u_hitParam2);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin3, u_hitParam3);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin4, u_hitParam4);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin5, u_hitParam5);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin6, u_hitParam6);
  rippleSum += ffEvalRipple(vWorldPos, u_hitOrigin7, u_hitParam7);

  // Depth-intersection glow (near ground/geometry seam or silhouette grazing)
  float intersectSeam = 0.0;
  if (u_ffParams1.x > 0.5) {
    float seamBand = exp(-abs(vLocalPos.y + u_ffParams0.x * 0.92) / max(u_ffParams1.y, 0.05));
    intersectSeam = max(seamBand, smoothstep(0.85, 1.0, fresnel) * 0.75);
  }

  float scanPulse = 0.85 + 0.15 * sin(vLocalPos.y * 8.0 - uTime * 3.2);
  float energy = (fresnel * 0.78 + patternVal * (0.28 + 0.52 * fresnel) + intersectSeam * 0.85) * scanPulse + rippleSum * 1.35;
  vec3 hotColor = mix(u_ffColor, vec3(1.0, 0.96, 1.0), clamp(rippleSum * 0.65 + intersectSeam * 0.4, 0.0, 0.9));
  float alpha = clamp(energy * u_ffParams1.z, 0.0, 1.0);
  outColor = vec4(hotColor * (1.1 + rippleSum * 1.4), alpha);
}
`;

const FORCE_FIELD_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER_PRELUDE}
struct ForceFieldVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
  @location(4) vViewDepth: f32,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ForceFieldVarying {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let viewPos = aura.u_viewMatrix * world;
  var out: ForceFieldVarying;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.vViewDepth = -viewPos.z;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * viewPos);
  return out;
}
`;

const FORCE_FIELD_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn ffMod2(x: vec2<f32>, y: vec2<f32>) -> vec2<f32> {
  return x - y * floor(x / y);
}

fn ffHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn ffNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(ffHash21(i), ffHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(ffHash21(i + vec2<f32>(0.0, 1.0)), ffHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn ffHexEdge(p: vec2<f32>) -> f32 {
  let r = vec2<f32>(1.0, 1.7320508);
  let h = r * 0.5;
  let a = ffMod2(p, r) - h;
  let b = ffMod2(p - h, r) - h;
  let gv = select(b, a, dot(a, a) < dot(b, b));
  let edgeDist = 0.5 - max(dot(abs(gv), normalize(r)), abs(gv.x));
  return 1.0 - smoothstep(0.02, 0.09, edgeDist);
}

fn ffEvalRipple(wp: vec3<f32>, originRadius: vec4<f32>, params: vec4<f32>, time: f32) -> f32 {
  if (params.w < 0.5) { return 0.0; }
  let d = length(wp - originRadius.xyz);
  let delta = (d - originRadius.w) / max(params.z, 0.04);
  let band = exp(-(delta * delta));
  let fade = clamp(1.0 - params.y, 0.0, 1.0);
  let wave = 0.5 + 0.5 * sin((d - originRadius.w) * 18.0 - time * 14.0);
  return band * fade * params.x * (0.65 + 0.35 * wave);
}

@fragment fn fs_main(
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
  @location(4) vViewDepth: f32
) -> @location(0) vec4<f32> {
  let N = normalize(vWorldNormal);
  let V = normalize(aura.u_cameraPosition - vWorldPos);
  let ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let fresnel = pow(max(1.0 - ndotv, 1e-6), max(aura.u_ffParams0.z, 0.5));
  let _keepDepth = vViewDepth * 0.0;

  let pUv = vUv * aura.u_ffParams0.w;
  let patternCode = aura.u_ffParams0.y;
  var patternVal = 0.0;
  if (patternCode < 0.5) {
    patternVal = ffHexEdge(pUv);
  } else if (patternCode < 1.5) {
    let g = abs(fract(pUv - vec2<f32>(0.5)) - vec2<f32>(0.5)) / max(fwidth(pUv), vec2<f32>(0.002));
    patternVal = 1.0 - min(min(g.x, g.y), 1.0);
  } else {
    let n1 = ffNoise2(pUv * 0.55 + vec2<f32>(aura.u_time * 0.45, -aura.u_time * 0.3));
    let n2 = ffNoise2(pUv * 1.15 - vec2<f32>(aura.u_time * 0.65, aura.u_time * 0.4));
    patternVal = smoothstep(0.32, 0.78, sin((n1 + n2) * 5.2 + aura.u_time * 2.1) * 0.5 + 0.5);
  }

  var rippleSum = 0.0;
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin0, aura.u_hitParam0, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin1, aura.u_hitParam1, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin2, aura.u_hitParam2, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin3, aura.u_hitParam3, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin4, aura.u_hitParam4, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin5, aura.u_hitParam5, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin6, aura.u_hitParam6, aura.u_time);
  rippleSum = rippleSum + ffEvalRipple(vWorldPos, aura.u_hitOrigin7, aura.u_hitParam7, aura.u_time);

  var intersectSeam = 0.0;
  if (aura.u_ffParams1.x > 0.5) {
    let seamBand = exp(-abs(vLocalPos.y + aura.u_ffParams0.x * 0.92) / max(aura.u_ffParams1.y, 0.05));
    intersectSeam = max(seamBand, smoothstep(0.85, 1.0, fresnel) * 0.75);
  }

  let scanPulse = 0.85 + 0.15 * sin(vLocalPos.y * 8.0 - aura.u_time * 3.2);
  let energy = (fresnel * 0.78 + patternVal * (0.28 + 0.52 * fresnel) + intersectSeam * 0.85) * scanPulse + rippleSum * 1.35 + _keepDepth;
  let hotColor = mix(aura.u_ffColor, vec3<f32>(1.0, 0.96, 1.0), clamp(rippleSum * 0.65 + intersectSeam * 0.4, 0.0, 0.9));
  let alpha = clamp(energy * aura.u_ffParams1.z, 0.0, 1.0);
  return vec4<f32>(hotColor * (1.1 + rippleSum * 1.4), alpha);
}
`;

export class ForceFieldEffect {
  readonly radius: number;
  readonly pattern: ForceFieldPattern;
  readonly color: EnergyVfxVec3;
  readonly depthIntersect: boolean;
  readonly depthIntersectWidth: number;
  readonly fresnelPower: number;
  readonly patternScale: number;
  readonly opacity: number;
  readonly rippleSpeed: number;
  readonly rippleDuration: number;
  readonly rippleWidth: number;

  private readonly queue: ForceFieldHitRipple[] = [];
  private nextHitId = 1;

  constructor(options: ForceFieldOptions = {}) {
    const pattern = options.pattern ?? "hex";
    if (pattern !== "hex" && pattern !== "grid" && pattern !== "plasma") {
      throw new RangeError(`ForceFieldEffect: invalid pattern "${String(pattern)}". Expected "hex" | "grid" | "plasma".`);
    }
    this.radius = assertInRange(options.radius ?? 2.0, 0.05, 1000, "forceField.radius");
    this.pattern = pattern;
    this.color = options.color ? assertTuple3(options.color, "forceField.color") : Object.freeze([0.16, 0.78, 1.0] as const);
    this.depthIntersect = options.depthIntersect ?? true;
    this.depthIntersectWidth = assertInRange(options.depthIntersectWidth ?? 0.35, 0.01, 20, "forceField.depthIntersectWidth");
    this.fresnelPower = assertInRange(options.fresnelPower ?? 2.8, 0.25, 16, "forceField.fresnelPower");
    this.patternScale = assertInRange(options.patternScale ?? 14.0, 1, 256, "forceField.patternScale");
    this.opacity = assertInRange(options.opacity ?? 0.85, 0, 1, "forceField.opacity");
    this.rippleSpeed = assertInRange(options.rippleSpeed ?? 5.5, 0.1, 200, "forceField.rippleSpeed");
    this.rippleDuration = assertInRange(options.rippleDuration ?? 0.75, 0.05, 30, "forceField.rippleDuration");
    this.rippleWidth = assertInRange(options.rippleWidth ?? 0.38, 0.02, 20, "forceField.rippleWidth");
  }

  /** Enqueues a live expanding impact ripple ring at `worldPos` (bounded ring queue of size `8`). */
  hit(worldPos: EnergyVfxVec3, strength = 1.0): ForceFieldHitRipple {
    const origin = assertTuple3(worldPos, "forceField.hit.worldPos");
    const clampedStrength = assertInRange(strength, 0.01, 10, "forceField.hit.strength");
    const ripple: ForceFieldHitRipple = {
      id: this.nextHitId++,
      origin,
      strength: clampedStrength,
      age: 0,
      duration: this.rippleDuration,
      radius: 0,
      maxRadius: this.rippleSpeed * this.rippleDuration,
      ringWidth: this.rippleWidth
    };
    if (this.queue.length >= FORCE_FIELD_MAX_HITS) {
      this.queue.shift();
    }
    this.queue.push(ripple);
    return ripple;
  }

  /** Advances all queued impact ripples by `dt` seconds and expires completed ripples. */
  update(dt: number): readonly ForceFieldHitRipple[] {
    assertInRange(dt, 0, 10, "forceField.update.dt");
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const prev = this.queue[i]!;
      const nextAge = prev.age + dt;
      if (nextAge >= prev.duration) {
        this.queue.splice(i, 1);
      } else {
        this.queue[i] = {
          ...prev,
          age: nextAge,
          radius: nextAge * this.rippleSpeed
        };
      }
    }
    return this.getActiveHits();
  }

  getActiveHits(): readonly ForceFieldHitRipple[] {
    return this.queue.map((h) => Object.freeze({ ...h }));
  }

  clearHits(): void {
    this.queue.length = 0;
  }

  getUniforms(): Record<string, EnergyVfxUniformSpec> {
    const patternCode = this.pattern === "hex" ? 0 : this.pattern === "grid" ? 1 : 2;
    const uniforms: Record<string, EnergyVfxUniformSpec> = {
      u_ffColor: { type: "vec3", value: [this.color[0], this.color[1], this.color[2]] },
      u_ffParams0: { type: "vec4", value: [this.radius, patternCode, this.fresnelPower, this.patternScale] },
      u_ffParams1: { type: "vec4", value: [this.depthIntersect ? 1 : 0, this.depthIntersectWidth, this.opacity, this.queue.length] }
    };
    for (let i = 0; i < FORCE_FIELD_MAX_HITS; i++) {
      const h = this.queue[i];
      if (h) {
        uniforms[`u_hitOrigin${i}`] = { type: "vec4", value: [h.origin[0], h.origin[1], h.origin[2], h.radius] };
        uniforms[`u_hitParam${i}`] = { type: "vec4", value: [h.strength, h.age / h.duration, h.ringWidth, 1] };
      } else {
        uniforms[`u_hitOrigin${i}`] = { type: "vec4", value: [0, 0, 0, 0] };
        uniforms[`u_hitParam${i}`] = { type: "vec4", value: [0, 1, this.rippleWidth, 0] };
      }
    }
    return uniforms;
  }

  toShaderSpec(): EnergyVfxMaterialShaderSpec {
    const uniforms = this.getUniforms();
    const glsl = Object.freeze({ vertex: FORCE_FIELD_VERTEX_GLSL, fragment: FORCE_FIELD_FRAGMENT_GLSL });
    return Object.freeze({
      id: "force-field",
      glsl,
      standaloneGlsl: buildStandaloneGlslStages(glsl, uniforms),
      wgsl: Object.freeze({ vertex: FORCE_FIELD_VERTEX_WGSL, fragment: FORCE_FIELD_FRAGMENT_WGSL }),
      uniforms: Object.freeze(uniforms),
      transparent: true,
      depthWrite: false,
      blending: "additive",
      side: "double",
      metadata: Object.freeze({
        radius: this.radius,
        pattern: this.pattern,
        depthIntersect: this.depthIntersect,
        activeHits: this.queue.length
      })
    });
  }
}

export function createForceFieldShaderSpec(options: ForceFieldOptions = {}): EnergyVfxMaterialShaderSpec {
  return new ForceFieldEffect(options).toShaderSpec();
}

/* ========================================================================= */
/* 2. Burn / Teleport Dissolve (`noise` | `vertical` | `sphere`)             */
/* ========================================================================= */

export type DissolveMode = "noise" | "vertical" | "sphere";

export interface DissolveMaterialOptions {
  /** Dissolve completion ratio in [0, 1]. */
  readonly progress: number;
  /** Dissolve mask mode (default `"noise"`). */
  readonly mode?: DissolveMode;
  /** Base surface albedo RGB (default `[0.78, 0.80, 0.84]`). */
  readonly baseColor?: EnergyVfxVec3;
  /** Glowing ember rim colour RGB (default `[1.0, 0.36, 0.06]`). */
  readonly edgeColor?: EnergyVfxVec3;
  /** Glowing ember rim width in [0.005, 0.5] (default 0.08). */
  readonly edgeWidth?: number;
  /** Emissive intensity of the glowing ember edge in [0, 20] (default 4.2). */
  readonly emberIntensity?: number;
  /** 3D FBM noise frequency in [0.25, 32] (default 4.5). */
  readonly noiseScale?: number;
  /** Reference world origin for `"sphere"` / `"vertical"` dissolve (default `[0, 0, 0]`). */
  readonly origin?: EnergyVfxVec3;
  /** `[minY, maxY]` span for `"vertical"` mode (default `[-1, 2]`). */
  readonly verticalRange?: readonly [number, number];
  /** Maximum radius in metres for `"sphere"` mode (default 3.0). */
  readonly maxRadius?: number;
}

export interface DissolveMaterialSpec extends EnergyVfxMaterialShaderSpec {
  readonly id: "dissolve";
  readonly mode: DissolveMode;
  readonly progress: number;
  readonly edgeWidth: number;
  readonly emberIntensity: number;
}

const DISSOLVE_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const DISSOLVE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float disHash31(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float disNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = disHash31(i);
  float n100 = disHash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = disHash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = disHash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = disHash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = disHash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = disHash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = disHash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float disFbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * disNoise3(p);
    p = p * 2.03 + vec3(7.1, 13.7, 5.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  float progress = clamp(u_disParams0.x, 0.0, 1.0);
  float mode = u_disParams0.y;
  float edgeWidth = max(u_disParams0.z, 0.005);
  float emberIntensity = u_disParams0.w;
  float noiseScale = u_disParams1.x;

  float n = disFbm3(vWorldPos * noiseScale);
  float field = n;
  if (mode > 0.5 && mode < 1.5) {
    float span = max(u_disParams1.z - u_disParams1.y, 0.01);
    float yNorm = clamp((vWorldPos.y - u_disParams1.y) / span, 0.0, 1.0);
    field = clamp(yNorm * 0.78 + n * 0.22, 0.0, 1.0);
  } else if (mode >= 1.5) {
    float distNorm = clamp(length(vWorldPos - u_disOrigin) / max(u_disParams1.w, 0.01), 0.0, 1.0);
    field = clamp(distNorm * 0.78 + n * 0.22, 0.0, 1.0);
  }

  float threshold = progress * (1.0 + edgeWidth);
  if (field < threshold - edgeWidth) discard;

  float edgeFactor = 1.0 - smoothstep(threshold - edgeWidth, threshold, field);
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(vec3(0.45, 0.82, 0.35));
  float ndotl = 0.25 + 0.75 * max(dot(N, L), 0.0);
  vec3 lit = u_disBaseColor * ndotl;

  // Hot white-gold core inside glowing ember border
  vec3 emberGlow = mix(u_disEdgeColor, vec3(1.0, 0.94, 0.72), edgeFactor * edgeFactor) * emberIntensity;
  vec3 finalCol = mix(lit, lit * 0.25 + emberGlow, edgeFactor);
  outColor = vec4(finalCol, 1.0);
}
`;

const DISSOLVE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER_PRELUDE}
struct DissolveVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> DissolveVarying {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: DissolveVarying;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const DISSOLVE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn disHash31(p: vec3<f32>) -> f32 {
  var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn disNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = disHash31(i);
  let n100 = disHash31(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = disHash31(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = disHash31(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = disHash31(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = disHash31(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = disHash31(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = disHash31(i + vec3<f32>(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

fn disFbm3(p0: vec3<f32>) -> f32 {
  var p = p0;
  var v = 0.0;
  var a = 0.5;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * disNoise3(p);
    p = p * 2.03 + vec3<f32>(7.1, 13.7, 5.3);
    a = a * 0.5;
  }
  return v;
}

@fragment fn fs_main(
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _unused = vLocalPos.x * 0.0 + vUv.x * 0.0;
  let progress = clamp(aura.u_disParams0.x, 0.0, 1.0);
  let mode = aura.u_disParams0.y;
  let edgeWidth = max(aura.u_disParams0.z, 0.005);
  let emberIntensity = aura.u_disParams0.w;
  let noiseScale = aura.u_disParams1.x;

  let n = disFbm3(vWorldPos * noiseScale);
  var field = n;
  if (mode > 0.5 && mode < 1.5) {
    let span = max(aura.u_disParams1.z - aura.u_disParams1.y, 0.01);
    let yNorm = clamp((vWorldPos.y - aura.u_disParams1.y) / span, 0.0, 1.0);
    field = clamp(yNorm * 0.78 + n * 0.22, 0.0, 1.0);
  } else if (mode >= 1.5) {
    let distNorm = clamp(length(vWorldPos - aura.u_disOrigin) / max(aura.u_disParams1.w, 0.01), 0.0, 1.0);
    field = clamp(distNorm * 0.78 + n * 0.22, 0.0, 1.0);
  }

  let threshold = progress * (1.0 + edgeWidth);
  if (field < threshold - edgeWidth) { discard; }

  let edgeFactor = 1.0 - smoothstep(threshold - edgeWidth, threshold, field);
  let N = normalize(vWorldNormal);
  let L = normalize(vec3<f32>(0.45, 0.82, 0.35));
  let ndotl = 0.25 + 0.75 * max(dot(N, L), 0.0);
  let lit = aura.u_disBaseColor * ndotl;

  let emberGlow = mix(aura.u_disEdgeColor, vec3<f32>(1.0, 0.94, 0.72), edgeFactor * edgeFactor) * emberIntensity;
  let finalCol = mix(lit, lit * 0.25 + emberGlow, edgeFactor) + vec3<f32>(_unused);
  return vec4<f32>(finalCol, 1.0);
}
`;

export function createDissolveMaterialSpec(options: DissolveMaterialOptions): DissolveMaterialSpec {
  const mode: DissolveMode = options.mode ?? "noise";
  if (mode !== "noise" && mode !== "vertical" && mode !== "sphere") {
    throw new RangeError(`createDissolveMaterialSpec: invalid mode "${String(mode)}".`);
  }
  const progress = assertInRange(options.progress, 0, 1, "dissolve.progress");
  const edgeWidth = assertInRange(options.edgeWidth ?? 0.08, 0.005, 0.5, "dissolve.edgeWidth");
  const emberIntensity = assertInRange(options.emberIntensity ?? 4.2, 0, 20, "dissolve.emberIntensity");
  const noiseScale = assertInRange(options.noiseScale ?? 4.5, 0.25, 32, "dissolve.noiseScale");
  const baseColor = options.baseColor ? assertTuple3(options.baseColor, "dissolve.baseColor") : ([0.78, 0.8, 0.84] as const);
  const edgeColor = options.edgeColor ? assertTuple3(options.edgeColor, "dissolve.edgeColor") : ([1.0, 0.36, 0.06] as const);
  const origin = options.origin ? assertTuple3(options.origin, "dissolve.origin") : ([0, 0, 0] as const);
  const vMin = assertFinite(options.verticalRange?.[0] ?? -1, "dissolve.verticalRange[0]");
  const vMax = assertFinite(options.verticalRange?.[1] ?? 2, "dissolve.verticalRange[1]");
  if (vMax <= vMin) {
    throw new RangeError("createDissolveMaterialSpec: verticalRange[1] must exceed verticalRange[0].");
  }
  const maxRadius = assertInRange(options.maxRadius ?? 3.0, 0.01, 1000, "dissolve.maxRadius");
  const modeCode = mode === "noise" ? 0 : mode === "vertical" ? 1 : 2;

  const uniforms: Record<string, EnergyVfxUniformSpec> = {
    u_disBaseColor: { type: "vec3", value: [baseColor[0], baseColor[1], baseColor[2]] },
    u_disEdgeColor: { type: "vec3", value: [edgeColor[0], edgeColor[1], edgeColor[2]] },
    u_disOrigin: { type: "vec3", value: [origin[0], origin[1], origin[2]] },
    u_disParams0: { type: "vec4", value: [progress, modeCode, edgeWidth, emberIntensity] },
    u_disParams1: { type: "vec4", value: [noiseScale, vMin, vMax, maxRadius] }
  };

  const glsl = Object.freeze({ vertex: DISSOLVE_VERTEX_GLSL, fragment: DISSOLVE_FRAGMENT_GLSL });
  return Object.freeze({
    id: "dissolve",
    mode,
    progress,
    edgeWidth,
    emberIntensity,
    glsl,
    standaloneGlsl: buildStandaloneGlslStages(glsl, uniforms),
    wgsl: Object.freeze({ vertex: DISSOLVE_VERTEX_WGSL, fragment: DISSOLVE_FRAGMENT_WGSL }),
    uniforms: Object.freeze(uniforms),
    transparent: false,
    depthWrite: true,
    blending: "normal",
    side: "double",
    metadata: Object.freeze({ mode, progress, edgeWidth, emberIntensity, noiseScale })
  });
}

/** Deterministic CPU evaluation of dissolve visibility & ember-rim weight matching the shader. */
export function evaluateDissolveMask(
  worldPos: EnergyVfxVec3,
  spec: DissolveMaterialSpec
): { readonly discarded: boolean; readonly emberFactor: number; readonly field: number } {
  const p = assertTuple3(worldPos, "worldPos");
  const p0 = spec.uniforms.u_disParams0!.value as readonly number[];
  const p1 = spec.uniforms.u_disParams1!.value as readonly number[];
  const origin = spec.uniforms.u_disOrigin!.value as readonly number[];
  const progress = p0[0]!;
  const mode = p0[1]!;
  const edgeWidth = p0[2]!;
  const noiseScale = p1[0]!;

  // Deterministic scalar hash field approximation matching shader range [0, 1]
  const sx = Math.sin(p[0] * noiseScale * 1.7 + p[1] * 2.3 + p[2] * 3.1);
  const n = 0.5 + 0.5 * Math.sin(sx * 43.7585);
  let field = n;
  if (mode > 0.5 && mode < 1.5) {
    const yNorm = Math.min(1, Math.max(0, (p[1] - p1[1]!) / Math.max(p1[2]! - p1[1]!, 0.01)));
    field = Math.min(1, Math.max(0, yNorm * 0.78 + n * 0.22));
  } else if (mode >= 1.5) {
    const d = Math.hypot(p[0] - origin[0]!, p[1] - origin[1]!, p[2] - origin[2]!);
    const distNorm = Math.min(1, Math.max(0, d / Math.max(p1[3]!, 0.01)));
    field = Math.min(1, Math.max(0, distNorm * 0.78 + n * 0.22));
  }
  const threshold = progress * (1 + edgeWidth);
  if (field < threshold - edgeWidth) {
    return { discarded: true, emberFactor: 0, field };
  }
  const t = Math.min(1, Math.max(0, (field - (threshold - edgeWidth)) / Math.max(edgeWidth, 1e-5)));
  const smooth = t * t * (3 - 2 * t);
  return { discarded: false, emberFactor: 1 - smooth, field };
}

/* ========================================================================= */
/* 3. Anti-Aliased Barycentric Blueprint Wireframe                           */
/* ========================================================================= */

export interface BlueprintWireframeOptions {
  /** Wireframe line colour RGB (default `[0.22, 0.85, 1.0]`). */
  readonly lineColor?: EnergyVfxVec3;
  /** Interior blueprint fill tint RGB (default `[0.03, 0.14, 0.28]`). */
  readonly fillColor?: EnergyVfxVec3;
  /** Screen-space anti-aliased line thickness in pixels in [0.25, 8] (default 1.35). */
  readonly thickness?: number;
  /** Enable dashed technical drawing strokes (default false). */
  readonly dash?: boolean;
  /** Dash repetition frequency along triangle edges (default 12.0). */
  readonly dashFrequency?: number;
  /** Emissive wireframe glow multiplier in [0, 8] (default 1.4). */
  readonly glow?: number;
  /** Translucent interior panel opacity in [0, 1] (default 0.22). */
  readonly fillOpacity?: number;
}

export interface BlueprintWireframeSpec extends EnergyVfxMaterialShaderSpec {
  readonly id: "blueprint-wireframe";
  readonly thickness: number;
  readonly dash: boolean;
  readonly glow: number;
}

const BLUEPRINT_WIREFRAME_VERTEX_GLSL = /* glsl */ `
in vec3 a_barycentric;
out vec3 vBarycentric;
out vec3 vWorldPos;
out vec3 vWorldNormal;

void main() {
  vBarycentric = a_barycentric;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BLUEPRINT_WIREFRAME_FRAGMENT_GLSL = /* glsl */ `
in vec3 vBarycentric;
in vec3 vWorldPos;
in vec3 vWorldNormal;
out vec4 outColor;

void main() {
  float thickness = max(u_bpParams.x, 0.25);
  float dashEnabled = u_bpParams.y;
  float glow = u_bpParams.z;
  float fillOpacity = clamp(u_bpParams.w, 0.0, 1.0);

  vec3 fw = max(fwidth(vBarycentric), vec3(1e-5));
  vec3 edgeDist = smoothstep(vec3(0.0), fw * thickness, vBarycentric);
  float wire = 1.0 - min(min(edgeDist.x, edgeDist.y), edgeDist.z);

  if (dashEnabled > 0.5) {
    float edgeCoord = max(vBarycentric.x, max(vBarycentric.y, vBarycentric.z));
    float dashPattern = step(0.35, fract(edgeCoord * u_bpDashFreq + uTime * 0.6));
    wire *= dashPattern;
  }

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.2);

  vec3 fillCol = u_bpFillColor * (0.75 + 0.55 * rim);
  vec3 lineCol = u_bpLineColor * (1.0 + glow);
  vec3 color = mix(fillCol, lineCol, wire);
  float alpha = clamp(max(fillOpacity + rim * 0.22, wire), 0.0, 1.0);
  outColor = vec4(color, alpha);
}
`;

const BLUEPRINT_WIREFRAME_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER_PRELUDE}
struct BlueprintVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vBarycentric: vec3<f32>,
  @location(1) vWorldPos: vec3<f32>,
  @location(2) vWorldNormal: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_barycentric: vec3<f32>
) -> BlueprintVarying {
  let _keepUv = a_uv.x * 0.0;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: BlueprintVarying;
  out.vBarycentric = a_barycentric + vec3<f32>(_keepUv);
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const BLUEPRINT_WIREFRAME_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(
  @location(0) vBarycentric: vec3<f32>,
  @location(1) vWorldPos: vec3<f32>,
  @location(2) vWorldNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let thickness = max(aura.u_bpParams.x, 0.25);
  let dashEnabled = aura.u_bpParams.y;
  let glow = aura.u_bpParams.z;
  let fillOpacity = clamp(aura.u_bpParams.w, 0.0, 1.0);

  let fw = max(fwidth(vBarycentric), vec3<f32>(1e-5));
  let edgeDist = smoothstep(vec3<f32>(0.0), fw * thickness, vBarycentric);
  var wire = 1.0 - min(min(edgeDist.x, edgeDist.y), edgeDist.z);

  if (dashEnabled > 0.5) {
    let edgeCoord = max(vBarycentric.x, max(vBarycentric.y, vBarycentric.z));
    let dashPattern = step(0.35, fract(edgeCoord * aura.u_bpDashFreq + aura.u_time * 0.6));
    wire = wire * dashPattern;
  }

  let N = normalize(vWorldNormal);
  let V = normalize(aura.u_cameraPosition - vWorldPos);
  let rim = pow(max(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1e-6), 2.2);

  let fillCol = aura.u_bpFillColor * (0.75 + 0.55 * rim);
  let lineCol = aura.u_bpLineColor * (1.0 + glow);
  let color = mix(fillCol, lineCol, wire);
  let alpha = clamp(max(fillOpacity + rim * 0.22, wire), 0.0, 1.0);
  return vec4<f32>(color, alpha);
}
`;

export function createBlueprintWireframeSpec(options: BlueprintWireframeOptions = {}): BlueprintWireframeSpec {
  const lineColor = options.lineColor ? assertTuple3(options.lineColor, "blueprintWireframe.lineColor") : ([0.22, 0.85, 1.0] as const);
  const fillColor = options.fillColor ? assertTuple3(options.fillColor, "blueprintWireframe.fillColor") : ([0.03, 0.14, 0.28] as const);
  const thickness = assertInRange(options.thickness ?? 1.35, 0.25, 8, "blueprintWireframe.thickness");
  const dash = options.dash ?? false;
  const dashFrequency = assertInRange(options.dashFrequency ?? 12.0, 1, 64, "blueprintWireframe.dashFrequency");
  const glow = assertInRange(options.glow ?? 1.4, 0, 8, "blueprintWireframe.glow");
  const fillOpacity = assertInRange(options.fillOpacity ?? 0.22, 0, 1, "blueprintWireframe.fillOpacity");

  const uniforms: Record<string, EnergyVfxUniformSpec> = {
    u_bpLineColor: { type: "vec3", value: [lineColor[0], lineColor[1], lineColor[2]] },
    u_bpFillColor: { type: "vec3", value: [fillColor[0], fillColor[1], fillColor[2]] },
    u_bpParams: { type: "vec4", value: [thickness, dash ? 1 : 0, glow, fillOpacity] },
    u_bpDashFreq: { type: "f32", value: dashFrequency }
  };

  const glsl = Object.freeze({ vertex: BLUEPRINT_WIREFRAME_VERTEX_GLSL, fragment: BLUEPRINT_WIREFRAME_FRAGMENT_GLSL });
  return Object.freeze({
    id: "blueprint-wireframe",
    thickness,
    dash,
    glow,
    glsl,
    standaloneGlsl: buildStandaloneGlslStages(glsl, uniforms),
    wgsl: Object.freeze({ vertex: BLUEPRINT_WIREFRAME_VERTEX_WGSL, fragment: BLUEPRINT_WIREFRAME_FRAGMENT_WGSL }),
    uniforms: Object.freeze(uniforms),
    transparent: true,
    depthWrite: false,
    blending: "normal",
    side: "double",
    metadata: Object.freeze({ thickness, dash, dashFrequency, glow, fillOpacity })
  });
}

/**
 * De-indexes triangle mesh geometry and generates per-vertex barycentric coordinates
 * `(1,0,0), (0,1,0), (0,0,1)` for anti-aliased `fwidth()` wireframe rendering.
 */
export function buildBarycentricWireframeAttributes(
  positions: ArrayLike<number>,
  indices?: ArrayLike<number>
): { readonly positions: Float32Array; readonly barycentric: Float32Array; readonly triangleCount: number } {
  if (!positions || positions.length < 9 || positions.length % 3 !== 0) {
    throw new RangeError("buildBarycentricWireframeAttributes: positions must contain at least 3 vertices (multiple of 3 floats).");
  }
  const indexCount = indices ? indices.length : positions.length / 3;
  if (indexCount < 3 || indexCount % 3 !== 0) {
    throw new RangeError("buildBarycentricWireframeAttributes: triangle index count must be a positive multiple of 3.");
  }
  const outPos = new Float32Array(indexCount * 3);
  const outBary = new Float32Array(indexCount * 3);
  for (let i = 0; i < indexCount; i++) {
    const vi = indices ? indices[i]! : i;
    const src = vi * 3;
    const dst = i * 3;
    outPos[dst] = positions[src] ?? 0;
    outPos[dst + 1] = positions[src + 1] ?? 0;
    outPos[dst + 2] = positions[src + 2] ?? 0;
    const corner = i % 3;
    outBary[dst] = corner === 0 ? 1 : 0;
    outBary[dst + 1] = corner === 1 ? 1 : 0;
    outBary[dst + 2] = corner === 2 ? 1 : 0;
  }
  return { positions: outPos, barycentric: outBary, triangleCount: indexCount / 3 };
}

/* ========================================================================= */
/* 4. Camera-Facing Volumetric Laser Beam + Hit-Spark Endpoint               */
/* ========================================================================= */

export interface VolumetricLaserOptions {
  readonly from: EnergyVfxVec3;
  readonly direction: EnergyVfxVec3;
  /** Maximum beam reach in metres (default 40.0). */
  readonly maxRange?: number;
  /** Beam outer volumetric radius in metres (default 0.08). */
  readonly radius?: number;
  /** Outer plasma sheath RGB colour (default `[1.0, 0.14, 0.18]`). */
  readonly color?: EnergyVfxVec3;
  /** Inner incandescent core RGB colour (default `[2.0, 1.85, 1.65]`). */
  readonly coreColor?: EnergyVfxVec3;
  /** Emit deterministic sparks at beam endpoint (default true). */
  readonly hitSparks?: boolean;
  /** Emissive intensity multiplier (default 2.4). */
  readonly intensity?: number;
  /** Longitudinal energy scroll speed (default 8.0). */
  readonly pulseSpeed?: number;
  /** Number of segments along beam length (default 8). */
  readonly segments?: number;
}

export interface LaserHitSpark {
  readonly position: EnergyVfxVec3;
  readonly velocity: EnergyVfxVec3;
  readonly age: number;
  readonly lifetime: number;
}

const LASER_VERTEX_GLSL = /* glsl */ `
out vec2 vLaserUv;
out float vBeamLength;

void main() {
  // uv.x = normalized distance [0..1] along beam, uv.y = [-1..+1] cross-section side (encoded 0..1)
  float along = uv.x;
  float side = uv.y * 2.0 - 1.0;
  float len = max(u_laserParams.x, 0.001);
  float radius = max(u_laserParams.y, 0.002);

  vec3 beamDir = normalize(u_laserDir);
  vec3 centerPos = u_laserFrom + beamDir * (along * len);
  vec3 toCam = normalize(cameraPosition - centerPos + vec3(1e-5, 0.0, 0.0));
  vec3 right = normalize(cross(beamDir, toCam) + vec3(0.0, 1e-5, 0.0));

  vec3 worldPos = centerPos + right * (side * radius);
  vLaserUv = vec2(along, uv.y);
  vBeamLength = len;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const LASER_FRAGMENT_GLSL = /* glsl */ `
in vec2 vLaserUv;
in float vBeamLength;
out vec4 outColor;

void main() {
  float radial = abs(vLaserUv.y * 2.0 - 1.0);
  float core = exp(-pow(radial / 0.24, 2.0));
  float sheath = pow(clamp(1.0 - radial, 0.0, 1.0), 2.2);

  float pulse = 0.82 + 0.18 * sin(vLaserUv.x * vBeamLength * 3.5 - uTime * u_laserParams.w);
  float startCap = smoothstep(0.0, 0.03, vLaserUv.x);
  float endFlare = exp(-pow((1.0 - vLaserUv.x) * 16.0, 2.0)) * u_laserEndFlag;

  vec3 col = mix(u_laserColor, u_laserCoreColor, clamp(core * 0.88 + endFlare * 0.5, 0.0, 1.0));
  col *= u_laserParams.z * pulse * (sheath + core * 1.45 + endFlare * 1.2);
  float alpha = clamp((sheath * 0.72 + core * 0.95 + endFlare * 0.85) * startCap, 0.0, 1.0);
  if (alpha <= 0.004) discard;
  outColor = vec4(col * alpha, alpha);
}
`;

const LASER_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER_PRELUDE}
struct LaserVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vLaserUv: vec2<f32>,
  @location(1) vBeamLength: f32,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> LaserVarying {
  let _keep = a_position.x * 0.0 + a_normal.x * 0.0;
  let along = a_uv.x;
  let side = a_uv.y * 2.0 - 1.0;
  let beamLen = max(aura.u_laserParams.x, 0.001);
  let radius = max(aura.u_laserParams.y, 0.002);

  let beamDir = normalize(aura.u_laserDir);
  let centerPos = aura.u_laserFrom + beamDir * (along * beamLen);
  let toCam = normalize(aura.u_cameraPosition - centerPos + vec3<f32>(1e-5, 0.0, 0.0));
  let right = normalize(cross(beamDir, toCam) + vec3<f32>(0.0, 1e-5, 0.0));

  let worldPos = centerPos + right * (side * radius) + vec3<f32>(_keep);
  var out: LaserVarying;
  out.vLaserUv = vec2<f32>(along, a_uv.y);
  out.vBeamLength = beamLen;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(worldPos, 1.0));
  return out;
}
`;

const LASER_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(
  @location(0) vLaserUv: vec2<f32>,
  @location(1) vBeamLength: f32
) -> @location(0) vec4<f32> {
  let radial = abs(vLaserUv.y * 2.0 - 1.0);
  let coreRatio = radial / 0.24;
  let core = exp(-(coreRatio * coreRatio));
  let sheath = pow(max(clamp(1.0 - radial, 0.0, 1.0), 1e-6), 2.2);

  let pulse = 0.82 + 0.18 * sin(vLaserUv.x * vBeamLength * 3.5 - aura.u_time * aura.u_laserParams.w);
  let startCap = smoothstep(0.0, 0.03, vLaserUv.x);
  let endDelta = (1.0 - vLaserUv.x) * 16.0;
  let endFlare = exp(-(endDelta * endDelta)) * aura.u_laserEndFlag;

  var col = mix(aura.u_laserColor, aura.u_laserCoreColor, clamp(core * 0.88 + endFlare * 0.5, 0.0, 1.0));
  col = col * aura.u_laserParams.z * pulse * (sheath + core * 1.45 + endFlare * 1.2);
  let alpha = clamp((sheath * 0.72 + core * 0.95 + endFlare * 0.85) * startCap, 0.0, 1.0);
  if (alpha <= 0.004) { discard; }
  return vec4<f32>(col * alpha, alpha);
}
`;

export function buildLaserBeamGeometry(segments = 8): {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
} {
  const segs = Math.floor(assertInRange(segments, 1, 128, "laser.segments"));
  const vertCount = (segs + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array(segs * 6);
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const v0 = i * 2;
    const v1 = v0 + 1;
    positions[v0 * 3] = 0;
    positions[v0 * 3 + 1] = -0.5;
    positions[v0 * 3 + 2] = u;
    positions[v1 * 3] = 0;
    positions[v1 * 3 + 1] = 0.5;
    positions[v1 * 3 + 2] = u;
    normals[v0 * 3 + 1] = 1;
    normals[v1 * 3 + 1] = 1;
    uvs[v0 * 2] = u;
    uvs[v0 * 2 + 1] = 0;
    uvs[v1 * 2] = u;
    uvs[v1 * 2 + 1] = 1;
    if (i < segs) {
      const idx = i * 6;
      indices[idx] = v0;
      indices[idx + 1] = v0 + 2;
      indices[idx + 2] = v1;
      indices[idx + 3] = v1;
      indices[idx + 4] = v0 + 2;
      indices[idx + 5] = v1 + 2;
    }
  }
  return { positions, normals, uvs, indices };
}

export class VolumetricLaserEffect {
  private _from: EnergyVfxVec3;
  private _direction: EnergyVfxVec3;
  private _length: number;
  private _hasHit: boolean;
  readonly maxRange: number;
  readonly radius: number;
  readonly color: EnergyVfxVec3;
  readonly coreColor: EnergyVfxVec3;
  readonly hitSparks: boolean;
  readonly intensity: number;
  readonly pulseSpeed: number;
  readonly geometry: ReturnType<typeof buildLaserBeamGeometry>;

  private readonly sparks: LaserHitSpark[] = [];
  private sparkSeed = 0x51a5e123;

  constructor(options: VolumetricLaserOptions) {
    this._from = assertTuple3(options.from, "laser.from");
    const rawDir = assertTuple3(options.direction, "laser.direction");
    const dLen = Math.hypot(rawDir[0], rawDir[1], rawDir[2]);
    if (dLen <= 1e-6) {
      throw new RangeError("VolumetricLaserEffect: direction must be non-zero.");
    }
    this._direction = Object.freeze([rawDir[0] / dLen, rawDir[1] / dLen, rawDir[2] / dLen] as const);
    this.maxRange = assertInRange(options.maxRange ?? 40.0, 0.05, 10000, "laser.maxRange");
    this.radius = assertInRange(options.radius ?? 0.08, 0.002, 10, "laser.radius");
    this.color = options.color ? assertTuple3(options.color, "laser.color") : Object.freeze([1.0, 0.14, 0.18] as const);
    this.coreColor = options.coreColor ? assertTuple3(options.coreColor, "laser.coreColor") : Object.freeze([2.0, 1.85, 1.65] as const);
    this.hitSparks = options.hitSparks ?? true;
    this.intensity = assertInRange(options.intensity ?? 2.4, 0.05, 20, "laser.intensity");
    this.pulseSpeed = assertInRange(options.pulseSpeed ?? 8.0, 0, 100, "laser.pulseSpeed");
    this._length = this.maxRange;
    this._hasHit = false;
    this.geometry = buildLaserBeamGeometry(options.segments ?? 8);
  }

  get from(): EnergyVfxVec3 { return this._from; }
  get direction(): EnergyVfxVec3 { return this._direction; }
  get length(): number { return this._length; }
  get hasHit(): boolean { return this._hasHit; }

  get endpoint(): EnergyVfxVec3 {
    return Object.freeze([
      this._from[0] + this._direction[0] * this._length,
      this._from[1] + this._direction[1] * this._length,
      this._from[2] + this._direction[2] * this._length
    ] as const);
  }

  setRay(from: EnergyVfxVec3, direction: EnergyVfxVec3, hitDistance?: number): void {
    this._from = assertTuple3(from, "laser.setRay.from");
    const rawDir = assertTuple3(direction, "laser.setRay.direction");
    const dLen = Math.hypot(rawDir[0], rawDir[1], rawDir[2]);
    if (dLen <= 1e-6) {
      throw new RangeError("VolumetricLaserEffect.setRay: direction must be non-zero.");
    }
    this._direction = Object.freeze([rawDir[0] / dLen, rawDir[1] / dLen, rawDir[2] / dLen] as const);
    if (hitDistance !== undefined) {
      const clamped = assertInRange(hitDistance, 0.001, this.maxRange, "laser.setRay.hitDistance");
      this._length = clamped;
      this._hasHit = clamped < this.maxRange;
    } else {
      this._length = this.maxRange;
      this._hasHit = false;
    }
  }

  setEndpoints(from: EnergyVfxVec3, to: EnergyVfxVec3): void {
    const a = assertTuple3(from, "laser.setEndpoints.from");
    const b = assertTuple3(to, "laser.setEndpoints.to");
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1e-6) {
      throw new RangeError("VolumetricLaserEffect.setEndpoints: endpoints must be distinct.");
    }
    this._from = a;
    this._direction = Object.freeze([dx / dist, dy / dist, dz / dist] as const);
    this._length = Math.min(dist, this.maxRange);
    this._hasHit = dist <= this.maxRange;
  }

  private nextSparkRand(): number {
    this.sparkSeed = (Math.imul(this.sparkSeed, 1664525) + 1013904223) >>> 0;
    return this.sparkSeed / 4294967296;
  }

  /** Advances hit-spark simulation at the laser impact endpoint. */
  update(dt: number): readonly LaserHitSpark[] {
    assertInRange(dt, 0, 1, "laser.update.dt");
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i]!;
      const nextAge = s.age + dt;
      if (nextAge >= s.lifetime) {
        this.sparks.splice(i, 1);
      } else {
        const vy = s.velocity[1] - 9.81 * dt;
        this.sparks[i] = {
          position: [
            s.position[0] + s.velocity[0] * dt,
            s.position[1] + vy * dt,
            s.position[2] + s.velocity[2] * dt
          ],
          velocity: [s.velocity[0], vy, s.velocity[2]],
          age: nextAge,
          lifetime: s.lifetime
        };
      }
    }
    if (this.hitSparks && dt > 0) {
      const ep = this.endpoint;
      const emitCount = this._hasHit ? 3 : 1;
      for (let i = 0; i < emitCount && this.sparks.length < 32; i++) {
        const a = this.nextSparkRand() * Math.PI * 2;
        const speed = 1.5 + this.nextSparkRand() * 4.5;
        this.sparks.push({
          position: [ep[0], ep[1], ep[2]],
          velocity: [
            -this._direction[0] * speed * 0.6 + Math.cos(a) * speed * 0.7,
            Math.abs(Math.sin(a)) * speed * 0.8 + 0.8,
            -this._direction[2] * speed * 0.6 + Math.sin(a) * speed * 0.7
          ],
          age: 0,
          lifetime: 0.16 + this.nextSparkRand() * 0.24
        });
      }
    }
    return this.getHitSparks();
  }

  getHitSparks(): readonly LaserHitSpark[] {
    return this.sparks.map((s) => Object.freeze({ ...s }));
  }

  getUniforms(): Record<string, EnergyVfxUniformSpec> {
    return {
      u_laserFrom: { type: "vec3", value: [this._from[0], this._from[1], this._from[2]] },
      u_laserDir: { type: "vec3", value: [this._direction[0], this._direction[1], this._direction[2]] },
      u_laserColor: { type: "vec3", value: [this.color[0], this.color[1], this.color[2]] },
      u_laserCoreColor: { type: "vec3", value: [this.coreColor[0], this.coreColor[1], this.coreColor[2]] },
      u_laserParams: { type: "vec4", value: [this._length, this.radius, this.intensity, this.pulseSpeed] },
      u_laserEndFlag: { type: "f32", value: this.hitSparks ? 1 : 0 }
    };
  }

  toShaderSpec(): EnergyVfxMaterialShaderSpec {
    const uniforms = this.getUniforms();
    const glsl = Object.freeze({ vertex: LASER_VERTEX_GLSL, fragment: LASER_FRAGMENT_GLSL });
    return Object.freeze({
      id: "volumetric-laser",
      glsl,
      standaloneGlsl: buildStandaloneGlslStages(glsl, uniforms),
      wgsl: Object.freeze({ vertex: LASER_VERTEX_WGSL, fragment: LASER_FRAGMENT_WGSL }),
      uniforms: Object.freeze(uniforms),
      transparent: true,
      depthWrite: false,
      blending: "additive",
      side: "double",
      metadata: Object.freeze({
        maxRange: this.maxRange,
        length: this._length,
        radius: this.radius,
        hitSparks: this.hitSparks,
        endpoint: this.endpoint
      })
    });
  }
}

export function createVolumetricLaserShaderSpec(options: VolumetricLaserOptions): EnergyVfxMaterialShaderSpec {
  return new VolumetricLaserEffect(options).toShaderSpec();
}

/* ========================================================================= */
/* 5. Refractive Shockwave Ring (`ShockwaveEffect`)                          */
/* ========================================================================= */

export interface ShockwaveOptions {
  readonly origin: EnergyVfxVec3;
  /** Peak outer radius in metres (default 6.0). */
  readonly maxRadius?: number;
  /** Refractive displacement strength in [0, 2] (default 0.35). */
  readonly distortion?: number;
  /** Total wave expansion duration in seconds (default 0.65). */
  readonly duration?: number;
  /** Normalized radial band thickness in [0.02, 0.5] (default 0.14). */
  readonly ringWidth?: number;
  /** RGB chromatic dispersion offset across the shock crest (default 0.18). */
  readonly chromaticSplit?: number;
  /** Subtle energy crest tint RGB (default `[0.75, 0.92, 1.0]`). */
  readonly tint?: EnergyVfxVec3;
}

const SHOCKWAVE_VERTEX_GLSL = /* glsl */ `
out vec2 vShockUv;
out vec3 vWorldPos;

void main() {
  float currentRadius = max(u_shockParams.x, 0.001);
  vec3 scaled = position * currentRadius;
  vec3 worldPos = u_shockOrigin + scaled;
  vShockUv = uv;
  vWorldPos = worldPos;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const SHOCKWAVE_FRAGMENT_GLSL = /* glsl */ `
in vec2 vShockUv;
in vec3 vWorldPos;
out vec4 outColor;

void main() {
  vec2 centered = vShockUv * 2.0 - 1.0;
  float r = length(centered);
  float progress = clamp(u_shockParams.y, 0.0, 1.0);
  float distortion = u_shockParams.z;
  float ringWidth = max(u_shockParams.w, 0.02);

  float crest = 1.0 - ringWidth;
  float delta = (r - crest) / ringWidth;
  float wave = exp(-delta * delta * 3.5);
  float ripple = sin(delta * 4.5) * wave;

  // Chromatic dispersion fringe across leading & trailing shock edges
  float split = u_shockChroma;
  float rChan = exp(-pow((r - (crest + split * ringWidth)) / ringWidth, 2.0) * 3.5);
  float gChan = wave;
  float bChan = exp(-pow((r - (crest - split * ringWidth)) / ringWidth, 2.0) * 3.5);

  float fade = (1.0 - progress) * (1.0 - progress);
  vec3 chroma = vec3(rChan, gChan, bChan) * u_shockTint * (1.0 + distortion * 2.5 + abs(ripple) * 0.6);
  float alpha = clamp((wave * 0.85 + abs(ripple) * 0.25) * fade * smoothstep(1.0, 0.92, r), 0.0, 1.0);
  if (alpha <= 0.003) discard;
  outColor = vec4(chroma * alpha, alpha);
}
`;

const SHOCKWAVE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER_PRELUDE}
struct ShockwaveVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vShockUv: vec2<f32>,
  @location(1) vWorldPos: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ShockwaveVarying {
  let _keepN = a_normal.x * 0.0;
  let currentRadius = max(aura.u_shockParams.x, 0.001);
  let worldPos = aura.u_shockOrigin + a_position * currentRadius + vec3<f32>(_keepN);
  var out: ShockwaveVarying;
  out.vShockUv = a_uv;
  out.vWorldPos = worldPos;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(worldPos, 1.0));
  return out;
}
`;

const SHOCKWAVE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(
  @location(0) vShockUv: vec2<f32>,
  @location(1) vWorldPos: vec3<f32>
) -> @location(0) vec4<f32> {
  let _keepW = vWorldPos.x * 0.0;
  let centered = vShockUv * 2.0 - vec2<f32>(1.0);
  let r = length(centered);
  let progress = clamp(aura.u_shockParams.y, 0.0, 1.0);
  let distortion = aura.u_shockParams.z;
  let ringWidth = max(aura.u_shockParams.w, 0.02);

  let crest = 1.0 - ringWidth;
  let delta = (r - crest) / ringWidth;
  let wave = exp(-(delta * delta) * 3.5);
  let ripple = sin(delta * 4.5) * wave;

  let split = aura.u_shockChroma;
  let dR = (r - (crest + split * ringWidth)) / ringWidth;
  let dB = (r - (crest - split * ringWidth)) / ringWidth;
  let rChan = exp(-(dR * dR) * 3.5);
  let gChan = wave;
  let bChan = exp(-(dB * dB) * 3.5);

  let fade = (1.0 - progress) * (1.0 - progress);
  let chroma = vec3<f32>(rChan, gChan, bChan) * aura.u_shockTint * (1.0 + distortion * 2.5 + abs(ripple) * 0.6);
  let alpha = clamp((wave * 0.85 + abs(ripple) * 0.25) * fade * smoothstep(1.0, 0.92, r), 0.0, 1.0);
  if (alpha <= 0.003) { discard; }
  return vec4<f32>(chroma * alpha + vec3<f32>(_keepW), alpha);
}
`;

export function buildShockwaveRingGeometry(): {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
} {
  return {
    positions: new Float32Array([
      -1, 0, -1,
       1, 0, -1,
       1, 0,  1,
      -1, 0,  1
    ]),
    normals: new Float32Array([
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0
    ]),
    uvs: new Float32Array([
      0, 0,
      1, 0,
      1, 1,
      0, 1
    ]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3])
  };
}

export class ShockwaveEffect {
  private _origin: EnergyVfxVec3;
  readonly maxRadius: number;
  readonly distortion: number;
  readonly duration: number;
  readonly ringWidth: number;
  readonly chromaticSplit: number;
  readonly tint: EnergyVfxVec3;
  readonly geometry: ReturnType<typeof buildShockwaveRingGeometry>;

  private elapsed = 0;
  private active = true;

  constructor(options: ShockwaveOptions) {
    this._origin = assertTuple3(options.origin, "shockwave.origin");
    this.maxRadius = assertInRange(options.maxRadius ?? 6.0, 0.05, 500, "shockwave.maxRadius");
    this.distortion = assertInRange(options.distortion ?? 0.35, 0, 2, "shockwave.distortion");
    this.duration = assertInRange(options.duration ?? 0.65, 0.05, 30, "shockwave.duration");
    this.ringWidth = assertInRange(options.ringWidth ?? 0.14, 0.02, 0.5, "shockwave.ringWidth");
    this.chromaticSplit = assertInRange(options.chromaticSplit ?? 0.18, 0, 1, "shockwave.chromaticSplit");
    this.tint = options.tint ? assertTuple3(options.tint, "shockwave.tint") : Object.freeze([0.75, 0.92, 1.0] as const);
    this.geometry = buildShockwaveRingGeometry();
  }

  get origin(): EnergyVfxVec3 { return this._origin; }

  trigger(origin?: EnergyVfxVec3): void {
    if (origin !== undefined) {
      this._origin = assertTuple3(origin, "shockwave.trigger.origin");
    }
    this.elapsed = 0;
    this.active = true;
  }

  update(dt: number): number {
    assertInRange(dt, 0, 10, "shockwave.update.dt");
    if (!this.active) return 1;
    this.elapsed += dt;
    if (this.elapsed >= this.duration) {
      this.elapsed = this.duration;
      this.active = false;
    }
    return this.getProgress();
  }

  isActive(): boolean {
    return this.active;
  }

  getProgress(): number {
    return Math.min(1, Math.max(0, this.elapsed / this.duration));
  }

  getCurrentRadius(): number {
    const t = this.getProgress();
    const eased = 1 - Math.pow(1 - t, 3);
    return eased * this.maxRadius;
  }

  getCurrentDistortion(): number {
    return this.distortion * (1 - this.getProgress());
  }

  getUniforms(): Record<string, EnergyVfxUniformSpec> {
    return {
      u_shockOrigin: { type: "vec3", value: [this._origin[0], this._origin[1], this._origin[2]] },
      u_shockTint: { type: "vec3", value: [this.tint[0], this.tint[1], this.tint[2]] },
      u_shockParams: {
        type: "vec4",
        value: [this.getCurrentRadius(), this.getProgress(), this.getCurrentDistortion(), this.ringWidth]
      },
      u_shockChroma: { type: "f32", value: this.chromaticSplit }
    };
  }

  toShaderSpec(): EnergyVfxMaterialShaderSpec {
    const uniforms = this.getUniforms();
    const glsl = Object.freeze({ vertex: SHOCKWAVE_VERTEX_GLSL, fragment: SHOCKWAVE_FRAGMENT_GLSL });
    return Object.freeze({
      id: "shockwave-ring",
      glsl,
      standaloneGlsl: buildStandaloneGlslStages(glsl, uniforms),
      wgsl: Object.freeze({ vertex: SHOCKWAVE_VERTEX_WGSL, fragment: SHOCKWAVE_FRAGMENT_WGSL }),
      uniforms: Object.freeze(uniforms),
      transparent: true,
      depthWrite: false,
      blending: "additive",
      side: "double",
      metadata: Object.freeze({
        maxRadius: this.maxRadius,
        duration: this.duration,
        distortion: this.distortion,
        currentRadius: this.getCurrentRadius()
      })
    });
  }
}

export function createShockwaveShaderSpec(options: ShockwaveOptions): EnergyVfxMaterialShaderSpec {
  return new ShockwaveEffect(options).toShaderSpec();
}
