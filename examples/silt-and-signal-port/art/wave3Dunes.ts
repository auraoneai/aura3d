/**
 * Duneglide Wave-3 dunes & oasis activation:
 * - Deformable toroidal sand wakes (`world.groundTrail({ mode: "sand", span: 48, windInfill: 0.15 })`)
 *   stamped live under the gliding skiff with dual WebGL2 (GLSL 300 es) + WebGPU (WGSL) shader
 * - Procedural oasis palms (`world.tree({ species: "palm", season: "summer" })`) along the canal banks
 *   with zero extra GLB preloads (preserves 6.2.1 fast boot!).
 */
import {
  geometry,
  instances,
  material,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraCustomMaterialSpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { WGSL_CLIP, WGSL_MATH, wgslStage } from "../../shared/wgsl-twins";
import { chapterLook, keyDirection, linearOf } from "./look";
import { usesOriginalTerrain, type Terrain } from "../terrain";

const SAND_WAKE_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWakeNormal;
out vec3 vWakeWorld;
out vec2 vWakeUv;

void main() {
  vWakeUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float span = max(groundParams.x, 0.001);
  vec2 tuv = fract(wp.xz / span);
  vec4 deform = textureLod(trailMap, tuv, 0.0);
  float disp = deform.g * groundParams.z - deform.r * groundParams.y;
  vec3 worldN = normalize(normalMatrix * normal);
  wp.xyz += worldN * disp;
  vWakeWorld = wp.xyz;
  vWakeNormal = worldN;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SAND_WAKE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWakeNormal;
in vec3 vWakeWorld;
in vec2 vWakeUv;
out vec4 outColor;

void main() {
  float span = max(groundParams.x, 0.001);
  float maxDepth = groundParams.y;
  float bermHeight = groundParams.z;
  float texelStep = 1.0 / max(groundParams.w, 16.0);
  vec2 windDir = normalize(surfaceStyle.zw + vec2(1e-5, 0.0));

  vec2 uvT = fract(vWakeWorld.xz / span);
  vec4 center = texture(trailMap, uvT);
  float signal = max(center.r, max(center.g * 0.9, center.b * 0.85));
  if (signal < 0.015) discard;

  vec4 sL = texture(trailMap, fract(uvT - vec2(texelStep, 0.0)));
  vec4 sR = texture(trailMap, fract(uvT + vec2(texelStep, 0.0)));
  vec4 sD = texture(trailMap, fract(uvT - vec2(0.0, texelStep)));
  vec4 sU = texture(trailMap, fract(uvT + vec2(0.0, texelStep)));
  float hL = sL.g * bermHeight - sL.r * maxDepth;
  float hR = sR.g * bermHeight - sR.r * maxDepth;
  float hD = sD.g * bermHeight - sD.r * maxDepth;
  float hU = sU.g * bermHeight - sU.r * maxDepth;
  float cellMeters = max(span * texelStep, 0.01);
  vec2 slope = vec2((hR - hL) / (2.0 * cellMeters), (hU - hD) / (2.0 * cellMeters));

  float duneCoord = dot(vWakeWorld.xz, windDir) * 7.5 + sin(dot(vWakeWorld.xz, vec2(-windDir.y, windDir.x)) * 1.4) * 1.5;
  slope += windDir * (cos(duneCoord) * 0.14 * (1.0 - 0.85 * center.r));

  vec3 N = normalize(vWakeNormal + vec3(-slope.x * 2.4, 0.0, -slope.y * 2.4));
  vec3 L = normalize(sunDir);
  float ndotl = max(dot(N, L), 0.0);

  vec3 troughCol = vec3(0.42, 0.28, 0.16);
  vec3 bermCol = vec3(0.90, 0.76, 0.54);
  vec3 albedo = mix(bermCol, troughCol, clamp(center.r * 0.82 + center.b * 0.55 - center.g * 0.35, 0.0, 1.0));
  vec3 lit = albedo * (skyColor * 0.42 + sunColor * (0.78 * ndotl + 0.14));

  // Smooth fade at patch border so the follow patch never shows a rectangular edge
  vec2 edge = abs(vWakeUv - vec2(0.5)) * 2.0;
  float patchFade = 1.0 - smoothstep(0.76, 0.98, max(edge.x, edge.y));
  float alpha = clamp(smoothstep(0.015, 0.28, signal) * 0.86 * patchFade, 0.0, 0.88);
  outColor = vec4(lit, alpha);
}`;

const SAND_WAKE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct SandWakeOut {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) world: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SandWakeOut {
  var wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let span = max(aura.u_groundParams.x, 0.001);
  let tuv = fract(wp.xz / span);
  let deform = textureSampleLevel(u_trailMapTexture, u_trailMapSampler, tuv, 0.0);
  let disp = deform.g * aura.u_groundParams.z - deform.r * aura.u_groundParams.y;
  let worldN = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  wp = vec4<f32>(wp.xyz + worldN * disp, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: SandWakeOut;
  out.normal = worldN;
  out.world = wp.xyz;
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const SAND_WAKE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vWakeNormal: vec3<f32>,
  @location(1) vWakeWorld: vec3<f32>,
  @location(2) vWakeUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let span = max(aura.u_groundParams.x, 0.001);
  let maxDepth = aura.u_groundParams.y;
  let bermHeight = aura.u_groundParams.z;
  let texelStep = 1.0 / max(aura.u_groundParams.w, 16.0);
  let windDir = normalize(aura.u_surfaceStyle.zw + vec2<f32>(1e-5, 0.0));

  let uvT = fract(vWakeWorld.xz / span);
  let center = textureSample(u_trailMapTexture, u_trailMapSampler, uvT);
  let signal = max(center.r, max(center.g * 0.9, center.b * 0.85));
  if (signal < 0.015) { discard; }

  let sL = textureSample(u_trailMapTexture, u_trailMapSampler, fract(uvT - vec2<f32>(texelStep, 0.0)));
  let sR = textureSample(u_trailMapTexture, u_trailMapSampler, fract(uvT + vec2<f32>(texelStep, 0.0)));
  let sD = textureSample(u_trailMapTexture, u_trailMapSampler, fract(uvT - vec2<f32>(0.0, texelStep)));
  let sU = textureSample(u_trailMapTexture, u_trailMapSampler, fract(uvT + vec2<f32>(0.0, texelStep)));
  let hL = sL.g * bermHeight - sL.r * maxDepth;
  let hR = sR.g * bermHeight - sR.r * maxDepth;
  let hD = sD.g * bermHeight - sD.r * maxDepth;
  let hU = sU.g * bermHeight - sU.r * maxDepth;
  let cellMeters = max(span * texelStep, 0.01);
  var slope = vec2<f32>((hR - hL) / (2.0 * cellMeters), (hU - hD) / (2.0 * cellMeters));

  let duneCoord = dot(vWakeWorld.xz, windDir) * 7.5 + sin(dot(vWakeWorld.xz, vec2<f32>(-windDir.y, windDir.x)) * 1.4) * 1.5;
  slope = slope + windDir * (cos(duneCoord) * 0.14 * (1.0 - 0.85 * center.r));

  let N = normalize(vWakeNormal + vec3<f32>(-slope.x * 2.4, 0.0, -slope.y * 2.4));
  let L = normalize(aura.u_sunDir);
  let ndotl = max(dot(N, L), 0.0);

  let troughCol = vec3<f32>(0.42, 0.28, 0.16);
  let bermCol = vec3<f32>(0.90, 0.76, 0.54);
  let albedo = mix(bermCol, troughCol, clamp(center.r * 0.82 + center.b * 0.55 - center.g * 0.35, 0.0, 1.0));
  let lit = albedo * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.78 * ndotl + 0.14));

  let edge = abs(vWakeUv - vec2<f32>(0.5)) * 2.0;
  let patchFade = 1.0 - smoothstep(0.76, 0.98, max(edge.x, edge.y));
  let alpha = clamp(smoothstep(0.015, 0.28, signal) * 0.86 * patchFade, 0.0, 0.88);
  return vec4<f32>(lit, alpha);
}`;

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

interface CachedOasisPalm {
  readonly trunk: AuraCustomGeometrySpec;
  readonly leaves: AuraCustomGeometrySpec;
  readonly barkMaterial: AuraMaterialSpec;
  readonly leafMaterial: AuraMaterialSpec;
}

const PALM_CACHE = new Map<string, CachedOasisPalm>();

function oasisPalmVariant(
  seed: number,
  sunDirection: readonly [number, number, number],
  sunColor: readonly [number, number, number],
  skyColor: readonly [number, number, number],
  reducedMotion: boolean
): CachedOasisPalm {
  const key = `${seed}:${reducedMotion ? 0 : 1}:${sunColor.map((v) => v.toFixed(2)).join(",")}`;
  let entry = PALM_CACHE.get(key);
  if (!entry) {
    const built = world.tree({
      species: "palm",
      season: "summer",
      age: 1.0,
      wind: !reducedMotion,
      seed,
      castShadow: true,
      materialOptions: {
        sunDirection,
        sunColor,
        skyColor,
        windDirection: [0.82, -0.57],
        windStrength: reducedMotion ? 0 : 0.42,
        translucency: 0.78,
        mossStrength: 0.06,
        barkGrooveDepth: 0.96,
        castShadow: true
      }
    });
    const { trunk, leaves } = built.geometry;
    entry = {
      trunk: geometry.define({
        positions: trunk.positions,
        normals: trunk.normals,
        uvs: trunk.uvs,
        colors: trunk.colors,
        indices: trunk.indices
      }),
      leaves: geometry.define({
        positions: leaves.positions,
        normals: leaves.normals,
        uvs: leaves.uvs,
        colors: leaves.colors,
        indices: leaves.indices
      }),
      barkMaterial: built.materials.bark,
      leafMaterial: built.materials.leaves
    };
    PALM_CACHE.set(key, entry);
  }
  return entry;
}

/**
 * Botanical oasis palms (`world.tree({ species: "palm", season: "summer" })`) along both banks of the desert canal
 * using real `built.materials.{bark,leaves}` (feathered alpha-tested fronds + dappled sun shadows; zero origami cards).
 */
export function buildCanalOasisPalmNodes(
  chapter: number,
  terrain: Terrain,
  reducedMotion: boolean
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const look = chapterLook(chapter);
  const sunDir = keyDirection(look);
  const sunCol = linearOf(look.key.color);
  const skyCol = linearOf(look.sky.horizon);
  const original = usesOriginalTerrain(chapter);
  const canalHalf = original ? 25 : 16;
  const canalX = (z: number): number => 82 + Math.sin(z * 0.006) * 8 - (original ? 0 : 62);

  const buckets: AuraTransformSpec[][] = [[], [], []];
  const count = 30;
  const startZ = -34;
  const endZ = -Math.max(240, terrain.length - 80);
  for (let i = 0; i < count; i++) {
    const frac = (i + 0.5) / count;
    const z = startZ + (endZ - startZ) * frac + (hashDet(i * 7 + chapter * 13) - 0.5) * 18;
    const side = i % 2 === 0 ? -1 : 1;
    const bankOffset = canalHalf + 5.2 + hashDet(i * 11 + chapter * 19) * 6.8;
    const x = canalX(z) + side * bankOffset;
    const y = terrain.heightAt(x, z);
    if (!Number.isFinite(y) || y < 0.2) continue;
    const sc = 0.94 + hashDet(i * 17 + chapter * 23) * 0.46;
    const leanX = (hashDet(i * 31 + 5) - 0.5) * 0.14;
    const leanZ = (hashDet(i * 37 + 9) - 0.5) * 0.14;
    buckets[i % buckets.length]!.push({
      position: [x, y - 0.24, z],
      rotation: [leanX, hashDet(i * 29 + 3) * Math.PI * 2, leanZ],
      scale: [sc, sc, sc]
    });
  }

  const out: AuraNodeBuilder<AuraSceneNode>[] = [];
  const seeds = [808 + chapter * 17, 1609 + chapter * 17, 2411 + chapter * 17] as const;
  for (let b = 0; b < buckets.length; b++) {
    const transforms = buckets[b]!;
    if (transforms.length === 0) continue;
    const variant = oasisPalmVariant(seeds[b]!, sunDir, sunCol, skyCol, reducedMotion);
    out.push(
      instances.custom(variant.trunk, {
        name: `oasis-palms-trunk-${b}`,
        transforms,
        material: variant.barkMaterial,
        castShadow: true,
        receiveShadow: true
      }),
      instances.custom(variant.leaves, {
        name: `oasis-palms-leaves-${b}`,
        transforms,
        material: variant.leafMaterial,
        castShadow: true,
        receiveShadow: true
      })
    );
  }
  return out;
}

const PATCH_DIVS = 30;
const PATCH_SPAN = 44;

function buildSandPatchGeometry(
  centerX: number,
  centerZ: number,
  heightAt: (x: number, z: number) => number
): AuraCustomGeometrySpec {
  const verts = (PATCH_DIVS + 1) * (PATCH_DIVS + 1);
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices = new Uint32Array(PATCH_DIVS * PATCH_DIVS * 6);
  const half = PATCH_SPAN * 0.5;
  const step = PATCH_SPAN / PATCH_DIVS;

  let v = 0;
  for (let j = 0; j <= PATCH_DIVS; j++) {
    const vz = j / PATCH_DIVS;
    const wz = centerZ - half + j * step;
    for (let i = 0; i <= PATCH_DIVS; i++) {
      const vx = i / PATCH_DIVS;
      const wx = centerX - half + i * step;
      const wy = Math.max(0.05, heightAt(wx, wz)) + 0.05;
      const pOff = v * 3;
      positions[pOff] = wx;
      positions[pOff + 1] = wy;
      positions[pOff + 2] = wz;
      normals[pOff] = 0;
      normals[pOff + 1] = 1;
      normals[pOff + 2] = 0;
      uvs[v * 2] = vx;
      uvs[v * 2 + 1] = vz;
      v++;
    }
  }

  let k = 0;
  const stride = PATCH_DIVS + 1;
  for (let j = 0; j < PATCH_DIVS; j++) {
    for (let i = 0; i < PATCH_DIVS; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }

  return geometry.dynamic({ positions, normals, uvs, indices });
}

export interface DuneSandTrailRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly trail: ReturnType<typeof world.groundTrail>;
  update(
    app: AuraApp,
    x: number,
    z: number,
    boardAlt: number,
    speed: number,
    overCanal: boolean,
    dt: number,
    heightAt: (x: number, z: number) => number
  ): void;
}

/**
 * Live deformable toroidal sand-wake system (`world.groundTrail({ mode: "sand", span: 48, windInfill: 0.15 })`)
 * following the Duneglide skiff with zero full-valley overdraw.
 */
export function createDuneSandTrail(chapter: number, terrain: Terrain): DuneSandTrailRuntime {
  const trail = world.groundTrail({
    id: `duneglide-sand-trail-${chapter}`,
    mode: "sand",
    span: 48,
    resolution: 128,
    windInfill: 0.15
  });
  const look = chapterLook(chapter);
  const sunDir = keyDirection(look);
  const sunColor = linearOf(look.key.color);
  const skyColor = linearOf(look.sky.horizon);
  const field = trail.handle.field;

  const nodeId = "dune-sand-trail";
  const initialSpec = buildSandPatchGeometry(0, 0, (x, z) => terrain.heightAt(x, z));
  const node = geometry
    .custom(initialSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: SAND_WAKE_VERTEX_GLSL, fragment: SAND_WAKE_FRAGMENT_GLSL },
        wgsl: { vertex: SAND_WAKE_VERTEX_WGSL, fragment: SAND_WAKE_FRAGMENT_WGSL },
        uniforms: {
          trailMap: { type: "texture2d", value: trail.handle.trailTexture },
          groundParams: { type: "vec4", value: [field.span, field.maxDepth, field.bermHeight, field.resolution] },
          surfaceStyle: { type: "vec4", value: [1, field.sparkle, field.windDirX, field.windDirZ] },
          sunDir: { type: "vec3", value: [...sunDir] },
          sunColor: { type: "color3", value: [...sunColor] },
          skyColor: { type: "color3", value: [...skyColor] }
        },
        transparent: true,
        depthWrite: false
      })
    })
    .runtime({ id: nodeId });

  let lastX = Number.NaN;
  let lastZ = Number.NaN;
  let patchSnapX = Number.NaN;
  let patchSnapZ = Number.NaN;

  return {
    nodeId,
    node,
    trail,
    update(app, x, z, boardAlt, speed, isOverCanal, dt, heightAt) {
      const clampedDt = Math.max(0, Math.min(0.1, dt));
      trail.handle.recenter(x, z);
      if (!isOverCanal && boardAlt < 4.5 && Number.isFinite(lastX)) {
        const dist = Math.hypot(x - lastX, z - lastZ);
        if (dist > 0.05 && dist < 24) {
          const depth = Math.max(0.28, Math.min(0.92, (1 - boardAlt / 4.5) * (0.45 + Math.min(1, Math.abs(speed) / 40) * 0.55)));
          trail.handle.stampTireRut(lastX, lastZ, x, z, 1.45, depth);
        } else if (boardAlt < 2.2) {
          trail.handle.stampFootprint(x, z, 1.1, 0.42);
        }
      }
      lastX = x;
      lastZ = z;
      trail.handle.step(clampedDt);
      trail.handle.flush();

      const snapX = Math.round(x / 4) * 4;
      const snapZ = Math.round(z / 4) * 4;
      if (snapX !== patchSnapX || snapZ !== patchSnapZ) {
        patchSnapX = snapX;
        patchSnapZ = snapZ;
        const handle = app.nodes.get?.(nodeId) as { setGeometry?(spec: AuraCustomGeometrySpec): void } | undefined;
        handle?.setGeometry?.(buildSandPatchGeometry(snapX, snapZ, heightAt));
      }
    }
  };
}

/* ========================================================================== */
/* 3. Distant Swirling Desert Dust Devil (Paired GLSL ES 3.00 + WebGPU WGSL)  */
/* ========================================================================== */

const DUST_DEVIL_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vDdWorld;
out vec3 vDdNormal;
out vec2 vDdUv;

void main() {
  float h = clamp(uv.y, 0.0, 1.0);
  float t = siltTime * motionScale;
  float spin = t * (2.6 + (1.0 - h) * 1.6) + h * 7.5;
  float cs = cos(spin), sn = sin(spin);
  vec3 p = position;
  vec2 rotXZ = vec2(p.x * cs - p.z * sn, p.x * sn + p.z * cs);
  // Sinuous thermal snake sway rising off the sun-baked outer dunes
  float swayX = sin(t * 0.72 + h * 4.4) * (1.8 + h * 7.2) + sin(t * 0.21) * 18.0;
  float swayZ = cos(t * 0.58 + h * 3.9) * (1.6 + h * 6.4) + cos(t * 0.17) * 14.0;
  p.x = rotXZ.x + swayX;
  p.z = rotXZ.y + swayZ;
  vec3 nLocal = vec3(normal.x * cs - normal.z * sn, normal.y, normal.x * sn + normal.z * cs);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vDdWorld = wp.xyz;
  vDdNormal = normalize(normalMatrix * nLocal);
  vDdUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const DUST_DEVIL_FRAGMENT_GLSL = /* glsl */ `
in vec3 vDdWorld;
in vec3 vDdNormal;
in vec2 vDdUv;
out vec4 outColor;

float ddHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ddNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(ddHash(i), ddHash(i + vec2(1.0, 0.0)), u.x),
    mix(ddHash(i + vec2(0.0, 1.0)), ddHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 N = normalize(vDdNormal);
  vec3 V = normalize(cameraPosition - vDdWorld);
  vec3 L = normalize(sunDir);
  float h = clamp(vDdUv.y, 0.0, 1.0);
  float t = siltTime * motionScale;

  // Spiraling sand-laden vortex bands climbing the column
  float spiralA = ddNoise(vec2(vDdUv.x * 8.0 + h * 11.0 - t * 1.4, h * 9.0 - t * 1.85));
  float spiralB = ddNoise(vec2(vDdUv.x * 16.0 - h * 14.0 + t * 2.1, h * 18.0 - t * 2.9));
  float wisps = spiralA * 0.62 + spiralB * 0.38;
  float band = smoothstep(0.28, 0.78, wisps);

  float rim = pow(max(1.0 - abs(dot(N, V)), 0.0001), 1.55);
  float coreSoft = smoothstep(0.02, 0.38, abs(dot(N, V)));
  float vertFade = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.70, 1.0, h));
  float basePlume = (1.0 - smoothstep(0.0, 0.28, h)) * 0.55;

  float ndl = 0.42 + 0.58 * max(dot(N, L), 0.0);
  float backlit = pow(max(dot(-V, L), 0.0), 3.0) * rim;
  vec3 col = mix(dustShadow, dustLit, clamp(ndl * 0.78 + band * 0.26, 0.0, 1.0)) + sunColor * backlit * 0.55;
  float alpha = clamp((band * 0.46 + basePlume) * vertFade * (0.45 + 0.55 * coreSoft), 0.0, 0.68);
  if (alpha < 0.015) discard;
  outColor = vec4(col, alpha);
}`;

const DUST_DEVIL_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct DustDevilOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vDdWorld: vec3<f32>,
  @location(1) vDdNormal: vec3<f32>,
  @location(2) vDdUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> DustDevilOut {
  let h = clamp(a_uv.y, 0.0, 1.0);
  let t = aura.u_siltTime * aura.u_motionScale;
  let spin = t * (2.6 + (1.0 - h) * 1.6) + h * 7.5;
  let cs = cos(spin);
  let sn = sin(spin);
  let rotXZ = vec2<f32>(a_position.x * cs - a_position.z * sn, a_position.x * sn + a_position.z * cs);
  let swayX = sin(t * 0.72 + h * 4.4) * (1.8 + h * 7.2) + sin(t * 0.21) * 18.0;
  let swayZ = cos(t * 0.58 + h * 3.9) * (1.6 + h * 6.4) + cos(t * 0.17) * 14.0;
  let p = vec3<f32>(rotXZ.x + swayX, a_position.y, rotXZ.y + swayZ);
  let nLocal = vec3<f32>(a_normal.x * cs - a_normal.z * sn, a_normal.y, a_normal.x * sn + a_normal.z * cs);
  let wp = aura.u_modelMatrix * vec4<f32>(p, 1.0);
  var out: DustDevilOut;
  out.vDdWorld = wp.xyz;
  out.vDdNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, nLocal));
  out.vDdUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

const DUST_DEVIL_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
fn ddHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn ddNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(ddHash(i), ddHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(ddHash(i + vec2<f32>(0.0, 1.0)), ddHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}
@fragment fn fs_main(
  @location(0) vDdWorld: vec3<f32>,
  @location(1) vDdNormal: vec3<f32>,
  @location(2) vDdUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = a3dSafeNormalize3(vDdNormal, vec3<f32>(0.0, 1.0, 0.0));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vDdWorld, vec3<f32>(0.0, 0.0, 1.0));
  let L = a3dSafeNormalize3(aura.u_sunDir, vec3<f32>(0.0, 1.0, 0.0));
  let h = clamp(vDdUv.y, 0.0, 1.0);
  let t = aura.u_siltTime * aura.u_motionScale;

  let spiralA = ddNoise(vec2<f32>(vDdUv.x * 8.0 + h * 11.0 - t * 1.4, h * 9.0 - t * 1.85));
  let spiralB = ddNoise(vec2<f32>(vDdUv.x * 16.0 - h * 14.0 + t * 2.1, h * 18.0 - t * 2.9));
  let wisps = spiralA * 0.62 + spiralB * 0.38;
  let band = smoothstep(0.28, 0.78, wisps);

  let rim = a3dPow(max(1.0 - abs(dot(N, V)), 0.0001), 1.55);
  let coreSoft = smoothstep(0.02, 0.38, abs(dot(N, V)));
  let vertFade = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.70, 1.0, h));
  let basePlume = (1.0 - smoothstep(0.0, 0.28, h)) * 0.55;

  let ndl = 0.42 + 0.58 * max(dot(N, L), 0.0);
  let backlit = a3dPow(max(dot(-V, L), 0.0), 3.0) * rim;
  let col = mix(aura.u_dustShadow, aura.u_dustLit, vec3<f32>(clamp(ndl * 0.78 + band * 0.26, 0.0, 1.0))) + aura.u_sunColor * backlit * 0.55;
  let alpha = clamp((band * 0.46 + basePlume) * vertFade * (0.45 + 0.55 * coreSoft), 0.0, 0.68);
  if (alpha < 0.015) { discard; }
  return vec4<f32>(col, alpha);
}`);

function dustDevilSpec(chapter: number, reducedMotion: boolean): AuraCustomMaterialSpec {
  const look = chapterLook(chapter);
  return {
    glsl: { vertex: DUST_DEVIL_VERTEX_GLSL, fragment: DUST_DEVIL_FRAGMENT_GLSL },
    wgsl: { vertex: DUST_DEVIL_VERTEX_WGSL, fragment: DUST_DEVIL_FRAGMENT_WGSL },
    uniforms: {
      dustLit: { type: "color3", value: look.night ? linearOf("#756c96") : linearOf("#efc384") },
      dustShadow: { type: "color3", value: look.night ? linearOf("#332f58") : linearOf("#9d5c34") },
      sunDir: { type: "vec3", value: keyDirection(look) },
      sunColor: { type: "color3", value: linearOf(look.key.color) },
      siltTime: { type: "f32", value: 0 },
      motionScale: { type: "f32", value: reducedMotion ? 0.12 : 1.0 }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "normal"
  };
}

let cachedDustDevilGeo: AuraCustomGeometrySpec | null = null;
function dustDevilGeometry(): AuraCustomGeometrySpec {
  if (!cachedDustDevilGeo) {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const shells = [
      { rScale: 0.72, height: 74, radialSegs: 20, heightSegs: 22 },
      { rScale: 1.05, height: 68, radialSegs: 22, heightSegs: 20 },
      { rScale: 1.48, height: 30, radialSegs: 20, heightSegs: 10 }
    ] as const;

    for (const sh of shells) {
      const baseV = positions.length / 3;
      const stride = sh.radialSegs + 1;
      for (let j = 0; j <= sh.heightSegs; j++) {
        const v = j / sh.heightSegs;
        const y = v * sh.height;
        // Flaring vortex profile: wide turbulent dust skirt at base, pinched neck, flaring upper funnel
        const baseSkirt = Math.exp(-v * 9.0) * 6.5;
        const funnel = 2.4 + Math.pow(v, 1.55) * 14.5;
        const r = (funnel + baseSkirt) * sh.rScale;
        for (let i = 0; i <= sh.radialSegs; i++) {
          const u = i / sh.radialSegs;
          const a = u * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          positions.push(ca * r, y, sa * r);
          normals.push(ca, 0.18, sa);
          uvs.push(u, v);
        }
      }
      for (let j = 0; j < sh.heightSegs; j++) {
        for (let i = 0; i < sh.radialSegs; i++) {
          const a = baseV + j * stride + i;
          const b = a + 1;
          const c = a + stride;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }
    cachedDustDevilGeo = geometry.define({ positions, normals, uvs, indices });
  }
  return cachedDustDevilGeo;
}

/** Distant swirling ochre desert dust devil twisting across the outer golden dunes (1 batched draw). */
export function buildDesertDustDevilNode(
  chapter: number,
  terrain: Terrain,
  reducedMotion: boolean
): AuraNodeBuilder<AuraSceneNode> {
  const original = usesOriginalTerrain(chapter);
  const dx = original ? 235 : -132;
  const dz = original ? -260 : -340;
  const groundY = Math.max(0.2, terrain.heightAt(dx, dz));
  return geometry
    .custom(dustDevilGeometry(), {
      name: "dune-dust-devil",
      material: material.custom(dustDevilSpec(chapter, reducedMotion)),
      castShadow: false,
      receiveShadow: false
    })
    .position(dx, groundY - 0.8, dz)
    .runtime({ id: "dune-dust-devil" }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/* ========================================================================== */
/* 4. Warm Desert Horizon Shimmer Band (Paired GLSL ES 3.00 + WebGPU WGSL)    */
/* ========================================================================== */

const SHIMMER_VERTEX_GLSL = /* glsl */ `
out vec2 vShUv;
out vec3 vShDir;
void main() {
  vShUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vShDir = normalize(position);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SHIMMER_FRAGMENT_GLSL = /* glsl */ `
in vec2 vShUv;
in vec3 vShDir;
out vec4 outColor;

void main() {
  float h = clamp(vShUv.y, 0.0, 1.0);
  float t = siltTime * motionScale;
  float ang = vShUv.x * 6.2831853;
  // Rising mirage heat-convection waves shimmering above the sun-baked horizon
  float waveA = sin(ang * 18.0 + sin(h * 14.0 - t * 2.2) * 1.4 + t * 0.45);
  float waveB = sin(ang * 33.0 - h * 26.0 + t * 3.1);
  float shimmer = 0.5 + 0.5 * (waveA * 0.58 + waveB * 0.42);
  float sunAlign = pow(max(dot(normalize(vShDir), normalize(sunDir)), 0.0), 3.0);
  float band = smoothstep(0.0, 0.24, h) * (1.0 - smoothstep(0.32, 0.96, h));
  float alpha = band * (0.10 + 0.14 * shimmer + 0.12 * sunAlign) * shimmerGain;
  if (alpha < 0.006) discard;
  vec3 col = mix(shimmerBase, shimmerHot, clamp(shimmer * 0.55 + sunAlign * 0.65, 0.0, 1.0));
  outColor = vec4(col, clamp(alpha, 0.0, 0.34));
}`;

const SHIMMER_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct ShimmerOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vShUv: vec2<f32>,
  @location(1) vShDir: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ShimmerOut {
  var out: ShimmerOut;
  out.vShUv = a_uv;
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vShDir = normalize(a_position);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

const SHIMMER_FRAGMENT_WGSL = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vShUv: vec2<f32>,
  @location(1) vShDir: vec3<f32>
) -> @location(0) vec4<f32> {
  let h = clamp(vShUv.y, 0.0, 1.0);
  let t = aura.u_siltTime * aura.u_motionScale;
  let ang = vShUv.x * 6.2831853;
  let waveA = sin(ang * 18.0 + sin(h * 14.0 - t * 2.2) * 1.4 + t * 0.45);
  let waveB = sin(ang * 33.0 - h * 26.0 + t * 3.1);
  let shimmer = 0.5 + 0.5 * (waveA * 0.58 + waveB * 0.42);
  let sunAlign = a3dPow(max(dot(a3dSafeNormalize3(vShDir, vec3<f32>(0.0, 0.0, -1.0)), a3dSafeNormalize3(aura.u_sunDir, vec3<f32>(0.0, 1.0, 0.0))), 0.0), 3.0);
  let band = smoothstep(0.0, 0.24, h) * (1.0 - smoothstep(0.32, 0.96, h));
  let alpha = band * (0.10 + 0.14 * shimmer + 0.12 * sunAlign) * aura.u_shimmerGain;
  if (alpha < 0.006) { discard; }
  let col = mix(aura.u_shimmerBase, aura.u_shimmerHot, vec3<f32>(clamp(shimmer * 0.55 + sunAlign * 0.65, 0.0, 1.0)));
  return vec4<f32>(col, clamp(alpha, 0.0, 0.34));
}`);

function horizonShimmerSpec(chapter: number, reducedMotion: boolean): AuraCustomMaterialSpec {
  const look = chapterLook(chapter);
  return {
    glsl: { vertex: SHIMMER_VERTEX_GLSL, fragment: SHIMMER_FRAGMENT_GLSL },
    wgsl: { vertex: SHIMMER_VERTEX_WGSL, fragment: SHIMMER_FRAGMENT_WGSL },
    uniforms: {
      shimmerBase: { type: "color3", value: look.night ? linearOf("#39467c") : linearOf("#f5bd76") },
      shimmerHot: { type: "color3", value: look.night ? linearOf("#7a8cc4") : linearOf("#ffebd0") },
      sunDir: { type: "vec3", value: keyDirection(look) },
      siltTime: { type: "f32", value: 0 },
      shimmerGain: { type: "f32", value: look.night ? 0.32 : 1.0 },
      motionScale: { type: "f32", value: reducedMotion ? 0.15 : 1.0 }
    },
    transparent: true,
    depthWrite: false,
    side: "double",
    blending: "additive"
  };
}

let cachedShimmerGeo: AuraCustomGeometrySpec | null = null;
function horizonShimmerGeometry(): AuraCustomGeometrySpec {
  if (!cachedShimmerGeo) {
    const segs = 48;
    const radius = 860;
    const yBottom = -6;
    const yTop = 66;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = u * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      positions.push(x, yBottom, z, x, yTop, z);
      uvs.push(u, 0, u, 1);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    cachedShimmerGeo = geometry.define({ positions, uvs, indices });
  }
  return cachedShimmerGeo;
}

/** Warm desert horizon heat-shimmer mirage band encircling the sunlit skyline (1 draw). */
export function buildDesertHorizonShimmerNode(
  chapter: number,
  reducedMotion: boolean
): AuraNodeBuilder<AuraSceneNode> {
  return geometry
    .custom(horizonShimmerGeometry(), {
      name: "dune-horizon-shimmer",
      material: material.custom(horizonShimmerSpec(chapter, reducedMotion)),
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "dune-horizon-shimmer" }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/* ========================================================================== */
/* 5. Soaring Desert Birds Circling Over Dunes & Arches (Paired GLSL + WGSL)  */
/* ========================================================================== */

const BIRDS_VERTEX_GLSL = /* glsl */ `
layout(location = 4) in vec4 a_color;
out float vWingLit;

void main() {
  // a_color: r = orbitPhase01, g = orbitTier01, b = wingFrac01, a = birdSlot01
  float phase = a_color.r * 6.2831853;
  float tier = a_color.g;
  float wingSpan = a_color.b;
  float slot = a_color.a;
  float t = siltTime * motionScale;

  float radius = mix(42.0, 148.0, tier);
  float speed = mix(0.24, 0.13, tier) * (slot > 0.5 ? 1.0 : -1.0);
  float ang = phase + t * speed;
  float cx = mix(-40.0, 140.0, fract(slot * 3.71));
  float cz = mix(-460.0, -45.0, fract(slot * 5.13 + 0.19));
  float alt = mix(24.0, 62.0, tier) + sin(t * 0.45 + phase * 2.0) * 4.5;

  // Bird heading tangent along circular thermal orbit
  float dirSign = slot > 0.5 ? 1.0 : -1.0;
  vec3 fwd = normalize(vec3(-sin(ang) * dirSign, 0.0, cos(ang) * dirSign));
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  vec3 up = vec3(0.0, 1.0, 0.0);

  // Graceful soaring glide punctuated by wingbeat flaps
  float flapCycle = sin(t * (3.8 + tier * 1.4) + phase * 5.0);
  float glideGate = smoothstep(-0.15, 0.65, sin(t * 0.52 + phase * 3.0));
  float flapY = flapCycle * glideGate * wingSpan * 0.85 + wingSpan * 0.18;

  // Bank gently inward into thermal circle
  float bank = 0.24 * dirSign;
  vec3 local = vec3(position.x, position.y + flapY, position.z);
  float bx = local.x * cos(bank) - local.y * sin(bank);
  float by = local.x * sin(bank) + local.y * cos(bank);

  vec3 orbitPos = vec3(cx + cos(ang) * radius, alt, cz + sin(ang) * radius);
  vec3 worldPos = orbitPos + right * bx + up * by + fwd * local.z;
  vWingLit = clamp(0.45 + 0.55 * wingSpan + 0.25 * flapCycle * glideGate, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(worldPos, 1.0);
}`;

const BIRDS_FRAGMENT_GLSL = /* glsl */ `
in float vWingLit;
out vec4 outColor;

void main() {
  vec3 col = mix(birdShadow, birdLit, vWingLit);
  outColor = vec4(col, 1.0);
}`;

const BIRDS_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BirdOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWingLit: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(4) a_color: vec4<f32>
) -> BirdOut {
  let phase = a_color.r * 6.2831853;
  let tier = a_color.g;
  let wingSpan = a_color.b;
  let slot = a_color.a;
  let t = aura.u_siltTime * aura.u_motionScale;

  let radius = mix(42.0, 148.0, tier);
  let dirSign = select(-1.0, 1.0, slot > 0.5);
  let speed = mix(0.24, 0.13, tier) * dirSign;
  let ang = phase + t * speed;
  let cx = mix(-40.0, 140.0, fract(slot * 3.71));
  let cz = mix(-460.0, -45.0, fract(slot * 5.13 + 0.19));
  let alt = mix(24.0, 62.0, tier) + sin(t * 0.45 + phase * 2.0) * 4.5;

  let fwd = normalize(vec3<f32>(-sin(ang) * dirSign, 0.0, cos(ang) * dirSign));
  let right = normalize(cross(fwd, vec3<f32>(0.0, 1.0, 0.0)));
  let up = vec3<f32>(0.0, 1.0, 0.0);

  let flapCycle = sin(t * (3.8 + tier * 1.4) + phase * 5.0);
  let glideGate = smoothstep(-0.15, 0.65, sin(t * 0.52 + phase * 3.0));
  let flapY = flapCycle * glideGate * wingSpan * 0.85 + wingSpan * 0.18;

  let bank = 0.24 * dirSign;
  let ly = a_position.y + flapY;
  let bx = a_position.x * cos(bank) - ly * sin(bank);
  let by = a_position.x * sin(bank) + ly * cos(bank);

  let orbitPos = vec3<f32>(cx + cos(ang) * radius, alt, cz + sin(ang) * radius);
  let worldPos = orbitPos + right * bx + up * by + fwd * a_position.z;
  var out: BirdOut;
  out.vWingLit = clamp(0.45 + 0.55 * wingSpan + 0.25 * flapCycle * glideGate, 0.0, 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(worldPos, 1.0));
  return out;
}`);

const BIRDS_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vWingLit: f32) -> @location(0) vec4<f32> {
  let col = mix(aura.u_birdShadow, aura.u_birdLit, vec3<f32>(vWingLit));
  return vec4<f32>(col, 1.0);
}`);

function desertBirdsSpec(chapter: number, reducedMotion: boolean): AuraCustomMaterialSpec {
  const look = chapterLook(chapter);
  return {
    glsl: { vertex: BIRDS_VERTEX_GLSL, fragment: BIRDS_FRAGMENT_GLSL },
    wgsl: { vertex: BIRDS_VERTEX_WGSL, fragment: BIRDS_FRAGMENT_WGSL },
    uniforms: {
      birdShadow: { type: "color3", value: look.night ? linearOf("#1a203e") : linearOf("#321f16") },
      birdLit: { type: "color3", value: look.night ? linearOf("#5a6694") : linearOf("#8c5634") },
      siltTime: { type: "f32", value: 0 },
      motionScale: { type: "f32", value: reducedMotion ? 0.12 : 1.0 }
    },
    side: "double"
  };
}

let cachedBirdsGeo: AuraCustomGeometrySpec | null = null;
function desertBirdsGeometry(): AuraCustomGeometrySpec {
  if (!cachedBirdsGeo) {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const count = 28;
    for (let i = 0; i < count; i++) {
      const phase01 = hashDet(i * 19 + 3);
      const tier01 = hashDet(i * 31 + 11);
      const slot01 = (i + 0.5) / count;
      const sc = 0.85 + hashDet(i * 43 + 7) * 0.65;
      const base = positions.length / 3;
      // Sleek swept desert hawk silhouette: nose, mid-body, forked tail, inner & outer left/right wings
      const pts: readonly (readonly [number, number, number, number])[] = [
        [0, 0, 1.15 * sc, 0.0],            // 0: beak/nose
        [0, 0, -0.95 * sc, 0.0],           // 1: tail root
        [-0.36 * sc, 0, -1.45 * sc, 0.12], // 2: tail left
        [0.36 * sc, 0, -1.45 * sc, 0.12],  // 3: tail right
        [-1.15 * sc, 0.06 * sc, 0.25 * sc, 0.48],  // 4: left inner wing
        [-2.35 * sc, 0.14 * sc, -0.32 * sc, 1.0],  // 5: left wingtip
        [1.15 * sc, 0.06 * sc, 0.25 * sc, 0.48],   // 6: right inner wing
        [2.35 * sc, 0.14 * sc, -0.32 * sc, 1.0]    // 7: right wingtip
      ];
      for (const [x, y, z, wf] of pts) {
        positions.push(x, y, z);
        colors.push(phase01, tier01, wf, slot01);
      }
      indices.push(
        base + 0, base + 4, base + 1,
        base + 4, base + 5, base + 1,
        base + 0, base + 1, base + 6,
        base + 6, base + 1, base + 7,
        base + 1, base + 2, base + 3
      );
    }
    cachedBirdsGeo = geometry.define({ positions, colors, indices });
  }
  return cachedBirdsGeo;
}

/** 28 soaring desert hawks circling gracefully in warm thermals over dunes & canyon arches (1 draw). */
export function buildDesertBirdsNode(
  chapter: number,
  reducedMotion: boolean
): AuraNodeBuilder<AuraSceneNode> {
  return geometry
    .custom(desertBirdsGeometry(), {
      name: "dune-desert-birds",
      material: material.custom(desertBirdsSpec(chapter, reducedMotion)),
      castShadow: false,
      receiveShadow: false
    })
    .runtime({ id: "dune-desert-birds" }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/** Exported paired GLSL+WGSL specs for shader validation tests. */
export function wave3AtmosphereSpecs(chapter = 0): readonly { readonly name: string; readonly spec: AuraCustomMaterialSpec }[] {
  return [
    { name: "dune-dust-devil", spec: dustDevilSpec(chapter, false) },
    { name: "dune-horizon-shimmer", spec: horizonShimmerSpec(chapter, false) },
    { name: "dune-desert-birds", spec: desertBirdsSpec(chapter, false) }
  ];
}
