/**
 * Patrol Wing — 6.4.2 Coastal Atmosphere & Living Sky Module.
 *
 * Paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) visual upgrades:
 * - Dramatic distant swirling coastal waterspout funnel rising from a foaming sea-spray ring
 * - Soaring coastal seabird thermal flocks gliding & flapping over cliffs, bay & sea stacks
 */
import {
  effects,
  geometry,
  instances,
  material,
  world,
  type AuraMaterialSpec,
  type AuraNodeInput,
  type AuraRuntimeNodeHandle,
  type AuraTransformSpec
} from "@aura3d/engine";

export const COASTAL_ATMO_IDS = ["patrol-waterspout"] as const;
export const PATROL_FLOCK_NODE_ID = "patrol-seabirds";

/* ========================================================================== */
/* 1. Swirling Coastal Waterspout Funnel (Paired GLSL + WGSL)                 */
/* ========================================================================== */

const WATERSPOUT_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vSpoutWorld;
out vec3 vSpoutNormal;
out vec2 vSpoutUv;

void main() {
  vec3 pos = position;
  float h = clamp(uv.y, 0.0, 1.0);
  // Living sinuous sway of the tall funnel column + subtle breathing pulse
  float swayX = sin(atmoTime * 0.65 + h * 3.8) * (4.5 * h * h);
  float swayZ = cos(atmoTime * 0.52 + h * 3.2) * (3.8 * h * h);
  float pulse = 1.0 + 0.06 * sin(atmoTime * 2.4 - h * 11.0);
  pos.x = pos.x * pulse + swayX;
  pos.z = pos.z * pulse + swayZ;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vSpoutWorld = wp.xyz;
  vSpoutNormal = normalize(normalMatrix * normal);
  vSpoutUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const WATERSPOUT_FRAGMENT_GLSL = /* glsl */ `
in vec3 vSpoutWorld;
in vec3 vSpoutNormal;
in vec2 vSpoutUv;
out vec4 outColor;

float wsHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float wsNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wsHash(i), wsHash(i + vec2(1.0, 0.0)), u.x),
    mix(wsHash(i + vec2(0.0, 1.0)), wsHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? vSpoutNormal : -vSpoutNormal);
  vec3 V = normalize(cameraPosition - vSpoutWorld);
  float h = clamp(vSpoutUv.y, 0.0, 1.0);

  // Helical upward-spiraling vortex bands
  float spiralA = wsNoise(vec2(vSpoutUv.x * 12.0 + h * 9.0 - atmoTime * 2.6, h * 7.5 - atmoTime * 0.95));
  float spiralB = wsNoise(vec2(vSpoutUv.x * 24.0 - h * 14.0 - atmoTime * 3.8, h * 15.0 - atmoTime * 1.6));
  float vortex = spiralA * 0.62 + spiralB * 0.38;

  // Foaming white sea-spray skirt at base (h < 0.16) & sunlit golden-silver rim
  float baseSpray = 1.0 - smoothstep(0.0, 0.18, h);
  float topFade = 1.0 - smoothstep(0.84, 1.0, h);
  float ndv = abs(dot(N, V));
  float rim = pow(max(1.0 - ndv, 0.0001), 1.8);
  float sunSide = clamp(dot(N, normalize(vec3(-0.91, 0.24, -0.33))) * 0.5 + 0.5, 0.0, 1.0);

  vec3 darkCore = vec3(0.14, 0.26, 0.42);
  vec3 mistCol = vec3(0.68, 0.80, 0.92);
  vec3 sunRimCol = vec3(1.0, 0.86, 0.68);
  vec3 col = mix(darkCore, mistCol, clamp(vortex * 0.78 + baseSpray * 0.45 + rim * 0.28, 0.0, 1.0));
  col = mix(col, sunRimCol, sunSide * (0.28 + 0.34 * rim));

  // Soft edge feather so cylinder silhouette reads as volumetric vapor
  float bodyAlpha = smoothstep(0.04, 0.38, ndv) * (0.36 + 0.48 * vortex + 0.32 * baseSpray) * topFade;
  outColor = vec4(col, clamp(bodyAlpha, 0.0, 0.84));
}`;

const WATERSPOUT_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct SpoutVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SpoutVertexOut {
  let t = aura.u_atmoTime;
  let h = clamp(a_uv.y, 0.0, 1.0);
  let swayX = sin(t * 0.65 + h * 3.8) * (4.5 * h * h);
  let swayZ = cos(t * 0.52 + h * 3.2) * (3.8 * h * h);
  let pulse = 1.0 + 0.06 * sin(t * 2.4 - h * 11.0);
  let pos = vec3<f32>(a_position.x * pulse + swayX, a_position.y, a_position.z * pulse + swayZ);
  let wp = aura.u_modelMatrix * vec4<f32>(pos, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: SpoutVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const WATERSPOUT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */

fn wsHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn wsNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(wsHash(i), wsHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(wsHash(i + vec2<f32>(0.0, 1.0)), wsHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment
fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vSpoutWorld: vec3<f32>,
  @location(1) vSpoutNormal: vec3<f32>,
  @location(2) vSpoutUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vSpoutNormal, vSpoutNormal, frontFacing));
  let V = normalize(aura.u_cameraPosition - vSpoutWorld);
  let h = clamp(vSpoutUv.y, 0.0, 1.0);
  let t = aura.u_atmoTime;

  let spiralA = wsNoise(vec2<f32>(vSpoutUv.x * 12.0 + h * 9.0 - t * 2.6, h * 7.5 - t * 0.95));
  let spiralB = wsNoise(vec2<f32>(vSpoutUv.x * 24.0 - h * 14.0 - t * 3.8, h * 15.0 - t * 1.6));
  let vortex = spiralA * 0.62 + spiralB * 0.38;

  let baseSpray = 1.0 - smoothstep(0.0, 0.18, h);
  let topFade = 1.0 - smoothstep(0.84, 1.0, h);
  let ndv = abs(dot(N, V));
  let rim = pow(max(1.0 - ndv, 0.0001), 1.8);
  let sunSide = clamp(dot(N, normalize(vec3<f32>(-0.91, 0.24, -0.33))) * 0.5 + 0.5, 0.0, 1.0);

  let darkCore = vec3<f32>(0.14, 0.26, 0.42);
  let mistCol = vec3<f32>(0.68, 0.80, 0.92);
  let sunRimCol = vec3<f32>(1.0, 0.86, 0.68);
  var col = mix(darkCore, mistCol, clamp(vortex * 0.78 + baseSpray * 0.45 + rim * 0.28, 0.0, 1.0));
  col = mix(col, sunRimCol, sunSide * (0.28 + 0.34 * rim));

  let bodyAlpha = smoothstep(0.04, 0.38, ndv) * (0.36 + 0.48 * vortex + 0.32 * baseSpray) * topFade;
  return vec4<f32>(col, clamp(bodyAlpha, 0.0, 0.84));
}`;

function createWaterspoutMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: WATERSPOUT_VERTEX_GLSL, fragment: WATERSPOUT_FRAGMENT_GLSL },
    wgsl: { vertex: WATERSPOUT_VERTEX_WGSL, fragment: WATERSPOUT_FRAGMENT_WGSL },
    uniforms: { atmoTime: { type: "f32", value: 0 } },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "normal",
    fog: false
  });
}

function buildWaterspoutGeometry() {
  const rings = 34;
  const segs = 28;
  const height = 195;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r += 1) {
    const t = r / rings;
    const y = -1.5 + t * height;
    // Wide foaming spray collar at sea level -> sleek curved vortex waist -> flared storm cloud funnel
    const sprayFoot = Math.exp(-Math.pow(t / 0.09, 2)) * 22;
    const cloudFlare = Math.pow(Math.max(0, t - 0.52) / 0.48, 2.2) * 34;
    const radius = 5.4 + t * 5.2 + sprayFoot + cloudFlare;
    const curveX = Math.sin(t * Math.PI * 1.15) * 14;
    const curveZ = (1 - Math.cos(t * Math.PI * 0.9)) * 7;
    for (let s = 0; s <= segs; s += 1) {
      const frac = s / segs;
      const ang = frac * Math.PI * 2;
      positions.push(curveX + Math.cos(ang) * radius, y, curveZ + Math.sin(ang) * radius);
      uvs.push(frac, t);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < segs; s += 1) {
      const a = r * stride + s;
      indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  const base = geometry.define({ positions, uvs, indices });
  return geometry.define({ positions, uvs, indices, normals: geometry.computeNormals(base) });
}

/** Dramatic distant coastal waterspout funnel out over the sapphire bay past the sea stacks. */
export function buildWaterspoutNode(): AuraNodeInput {
  return geometry
    .custom(buildWaterspoutGeometry(), {
      name: "distant coastal waterspout funnel",
      material: createWaterspoutMaterial(),
      castShadow: false,
      receiveShadow: false
    })
    .position(-820, 0, 290)
    .runtime({ id: "patrol-waterspout", mutable: true }) as unknown as AuraNodeInput;
}

/* ========================================================================== */
/* 2. Aura3D 6.4.2 Living World: Soaring Coastal Seabirds (`world.flock`)     */
/* ========================================================================== */

const SEABIRD_COUNT = 26;
let activePatrolFlock: ReturnType<typeof world.flock> | null = null;
const patrolBirdTransforms: AuraTransformSpec[] = new Array(SEABIRD_COUNT);

function computePatrolBirdTransforms(flock: ReturnType<typeof world.flock>): AuraTransformSpec[] {
  const sys = flock.system;
  for (let i = 0; i < sys.count; i += 1) {
    const i3 = i * 3;
    const x = sys.positions[i3]!;
    const y = sys.positions[i3 + 1]!;
    const z = sys.positions[i3 + 2]!;
    const vx = sys.velocities[i3]!;
    const vy = sys.velocities[i3 + 1]!;
    const vz = sys.velocities[i3 + 2]!;
    const horiz = Math.hypot(vx, vz) || 1;
    const yaw = Math.atan2(vx, vz);
    const pitch = -Math.atan2(vy, horiz) * 0.55;
    const phase = sys.wingPhases[i] ?? 0;
    const flapY = 0.72 + 0.35 * Math.sin(phase);
    const sc = 1.65 + (i % 4) * 0.25;
    patrolBirdTransforms[i] = {
      position: [x, y, z],
      rotation: [pitch, yaw, Math.sin(phase * 0.45) * 0.18],
      scale: [sc, sc * flapY, sc]
    };
  }
  return patrolBirdTransforms;
}

/** Builds a 26-bird soaring coastal seabird flock over the islands & departure bay (`world.flock`). */
export function buildSeabirdFlockNode(): AuraNodeInput {
  const flock = world.flock({
    id: PATROL_FLOCK_NODE_ID,
    preset: "birds",
    count: SEABIRD_COUNT,
    bounds: { min: [-360, 16, -90], max: [18, 56, 110] },
    species: 2,
    wingFlapSpeed: 5.8,
    minSpeed: 8.0,
    maxSpeed: 15.5,
    seed: 8841
  });
  activePatrolFlock = flock;
  const mesh = flock.handle.mesh;
  const birdGeo = geometry.define({
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices: Array.from(mesh.indices)
  });
  const colors = Array.from({ length: SEABIRD_COUNT }, (_, i) =>
    i % 3 === 0 ? "#f8fafc" : i % 3 === 1 ? "#e8eef5" : "#d4dfe9"
  );
  return instances
    .custom(birdGeo, {
      name: "soaring coastal seabirds",
      material: material.pbr({ name: "coastal seabird plumage", color: "#ffffff", roughness: 0.74, metalness: 0 }),
      transforms: computePatrolBirdTransforms(flock),
      colors,
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: PATROL_FLOCK_NODE_ID, mutable: true }) as unknown as AuraNodeInput;
}

export function stepPatrolSeabirdFlock(
  dt: number,
  resolve: (id: string) => AuraRuntimeNodeHandle | undefined
): void {
  if (!activePatrolFlock || dt <= 0) return;
  activePatrolFlock.step(Math.min(dt, 0.05));
  resolve(PATROL_FLOCK_NODE_ID)?.setInstances(computePatrolBirdTransforms(activePatrolFlock));
}

/* ========================================================================== */
/* 3. Aura3D 6.4.2 Explosion & Impact Shockwaves (`effects.shockwave`)        */
/* ========================================================================== */

/**
 * A ring lies flat in the air and the plane flies over it, so it sweeps the whole lower view. Rings are therefore dim, small
 * enough not to close round the camera, and at least this many seconds apart (WCAG 2.3.1 allows three flashes a second).
 */
export const PATROL_SHOCKWAVE_GAP = 0.7;
const PATROL_SHOCKWAVE_SLOTS = 2;
interface PatrolShockwaveSlot {
  readonly id: string;
  readonly builder: ReturnType<typeof effects.shockwave>;
  active: boolean;
}
const patrolShockwaves: PatrolShockwaveSlot[] = [];
let patrolShockCursor = 0;
let patrolShockRest = 0;

export function buildPatrolShockwaveNodes(): AuraNodeInput[] {
  patrolShockwaves.length = 0;
  patrolShockCursor = 0;
  patrolShockRest = 0;
  const nodes: AuraNodeInput[] = [];
  for (let i = 0; i < PATROL_SHOCKWAVE_SLOTS; i += 1) {
    const id = `patrol-shockwave-${i}`;
    const builder = effects.shockwave({
      name: id,
      origin: [0, -140, 0],
      maxRadius: i === 0 ? 5.5 : 6.5,
      // The kit also brightens the ring by its distortion.
      distortion: 0.1,
      duration: i === 0 ? 0.56 : 0.72,
      ringWidth: 0.16,
      chromaticSplit: 0.14,
      tint: i === 0 ? "#503a22" : "#55351a"
    });
    builder.update(builder.shockwave.duration);
    patrolShockwaves.push({ id, builder, active: false });
    nodes.push(
      builder
        .position(0, -140, 0)
        .scale(builder.shockwave.maxRadius)
        .runtime({ id, mutable: true }) as unknown as AuraNodeInput
    );
  }
  return nodes;
}

export function triggerPatrolShockwave(
  at: readonly number[],
  resolve: (id: string) => AuraRuntimeNodeHandle | undefined
): void {
  if (patrolShockwaves.length === 0 || patrolShockRest > 0) return;
  patrolShockRest = PATROL_SHOCKWAVE_GAP;
  const slot = patrolShockwaves[patrolShockCursor++ % patrolShockwaves.length]!;
  const origin: [number, number, number] = [at[0] ?? 0, Math.max(0.35, at[1] ?? 1.0), at[2] ?? 0];
  slot.builder.trigger(origin);
  slot.active = true;
  const h = resolve(slot.id);
  if (h) {
    const u = slot.builder.shockwave.getUniforms();
    h.setPosition(origin[0], origin[1], origin[2])
      .setScale(slot.builder.shockwave.maxRadius)
      .setVisible(true);
    h.setUniform?.("u_shockOrigin", [...(u.u_shockOrigin!.value as number[])]);
    h.setUniform?.("u_shockParams", [...(u.u_shockParams!.value as number[])]);
  }
}

export function stepPatrolShockwaves(
  dt: number,
  resolve: (id: string) => AuraRuntimeNodeHandle | undefined
): void {
  patrolShockRest = Math.max(0, patrolShockRest - dt);
  for (const slot of patrolShockwaves) {
    if (!slot.active) continue;
    slot.builder.update(Math.min(dt, 0.1));
    const h = resolve(slot.id);
    if (!slot.builder.shockwave.isActive()) {
      slot.active = false;
      h?.setPosition(0, -140, 0).setVisible(false);
      continue;
    }
    if (h) {
      const u = slot.builder.shockwave.getUniforms();
      h.setUniform?.("u_shockOrigin", [...(u.u_shockOrigin!.value as number[])]);
      h.setUniform?.("u_shockParams", [...(u.u_shockParams!.value as number[])]);
    }
  }
}
