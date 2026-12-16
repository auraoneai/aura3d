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
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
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

let cachedPalmSpecs: { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec } | null = null;

function oasisPalmSpecs(): { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec } {
  if (!cachedPalmSpecs) {
    const built = world.tree({ species: "palm", season: "summer", wind: true, seed: 808 });
    const { trunk, leaves } = built.geometry;
    cachedPalmSpecs = {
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
      })
    };
  }
  return cachedPalmSpecs;
}

/**
 * Procedural oasis palms (`world.tree({ species: "palm", season: "summer" })`) along both banks of the desert canal.
 * Zero extra GLB preloads; 2 instanced draws total.
 */
export function buildCanalOasisPalmNodes(
  chapter: number,
  terrain: Terrain,
  reducedMotion: boolean
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const palm = oasisPalmSpecs();
  const original = usesOriginalTerrain(chapter);
  const canalHalf = original ? 25 : 16;
  const canalX = (z: number): number => 82 + Math.sin(z * 0.006) * 8 - (original ? 0 : 62);

  const transforms: AuraTransformSpec[] = [];
  const count = 26;
  const startZ = -40;
  const endZ = -Math.max(240, terrain.length - 80);
  for (let i = 0; i < count; i++) {
    const frac = (i + 0.5) / count;
    const z = startZ + (endZ - startZ) * frac + (hashDet(i * 7 + chapter * 13) - 0.5) * 18;
    const side = i % 2 === 0 ? -1 : 1;
    const bankOffset = canalHalf + 5.5 + hashDet(i * 11 + chapter * 19) * 6.5;
    const x = canalX(z) + side * bankOffset;
    const y = terrain.heightAt(x, z);
    if (!Number.isFinite(y) || y < 0.25) continue;
    const sc = 0.92 + hashDet(i * 17 + chapter * 23) * 0.48;
    transforms.push({
      position: [x, y - 0.2, z],
      rotation: [0, hashDet(i * 29 + 3) * Math.PI * 2, 0],
      scale: [sc, sc, sc]
    });
  }
  if (transforms.length === 0) return [];

  const barkMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.92, metallic: 0 });
  const leafMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.80, metallic: 0, doubleSided: true });
  const windOpt = reducedMotion ? undefined : { directionDeg: 40, strength: 0.36, gustStrength: 0.3, assetHeight: 7 };

  return [
    instances.custom(palm.trunk, { name: "oasis-palms-trunk", transforms, material: barkMat, castShadow: false, receiveShadow: true }),
    instances.custom(palm.leaves, { name: "oasis-palms-leaves", transforms, material: leafMat, castShadow: false, receiveShadow: true, ...(windOpt ? { wind: windOpt } : {}) })
  ];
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
