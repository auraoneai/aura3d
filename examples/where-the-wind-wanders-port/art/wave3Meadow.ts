/**
 * The Bellkeeper's Walk Wave-3 meadow activation:
 * - Touch-reactive 8,000-blade GPU highland grass (`world.interactiveGrass`) stamped live by the walker's footsteps every frame
 * - Procedural autumn pine & aspen hillside grove accents (`world.tree`) with zero external GLBs.
 */
import {
  geometry,
  instances,
  material,
  texture,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { SEA_LEVEL, pathZ, streamInfo, terrainHeight } from "../terrain";
import type { DaylightFrame } from "../daylight";

const MEADOW_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vMeadowWorld;
out vec3 vMeadowNormal;
out vec2 vMeadowUv;
out float vMeadowTrample;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = clamp(uv.y, 0.0, 1.0);
  float hash = uv.x;

  vec2 delta = abs(wp.xz - stateExtent.xy);
  float halfExt = stateExtent.z * 0.5;
  vec2 trample = vec2(0.0);
  float cutHeight = 1.0;
  if (delta.x < halfExt && delta.y < halfExt && stateExtent.w > 0.0) {
    vec2 suv = fract(wp.xz * stateExtent.w);
    vec4 st = textureLod(grassState, suv, 0.0);
    trample = clamp((st.rg * 255.0 - 128.0) / 127.0, -1.0, 1.0);
    cutHeight = st.b;
  }

  float trampleMag = min(length(trample), 1.0);
  vec2 windDir = normalize(windParams.xy + vec2(1e-5, 0.0));
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.9 + windParams.z * 0.95);
  float gust = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 2.17 + wp.x * 0.34);
  float flutter = sin(grassTime * 6.0 + hash * 47.1 + t * 2.5) * 0.055 * windParams.z;
  vec2 windLean = windDir * (windParams.z * gust * 0.32 + flutter) * (1.0 - 0.75 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.52;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.26 + (1.0 - cutHeight) * 0.28) * t;

  vMeadowWorld = wp.xyz;
  vMeadowNormal = normalize(normalMatrix * normal);
  vMeadowUv = uv;
  vMeadowTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const MEADOW_GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vMeadowWorld;
in vec3 vMeadowNormal;
in vec2 vMeadowUv;
in float vMeadowTrample;
out vec4 outColor;

void main() {
  float t = clamp(vMeadowUv.y, 0.0, 1.0);
  float h = vMeadowUv.x;
  vec3 rootCol = vec3(0.11, 0.24, 0.07);
  vec3 tipCol = mix(vec3(0.30, 0.52, 0.16), vec3(0.52, 0.62, 0.22), fract(h * 9.31));
  vec3 col = mix(rootCol, tipCol, smoothstep(0.0, 0.9, t));

  // Highland wildflowers (heather lilac, buttercup gold, meadow cream)
  if (h > 0.87 && t > 0.56) {
    float petal = smoothstep(0.56, 0.82, t);
    float pick = fract(h * 41.9);
    vec3 flowerCol = pick < 0.38
      ? vec3(0.96, 0.80, 0.24)
      : (pick < 0.72 ? vec3(0.76, 0.52, 0.86) : vec3(0.98, 0.95, 0.84));
    col = mix(col, flowerCol, petal);
  }

  vec3 N = normalize(vMeadowNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vMeadowWorld);
  float ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  float backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.34;
  float ao = mix(0.45, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.70, vMeadowTrample);
  vec3 lit = col * (skyCol * 0.46 + sunCol * (0.82 * ndotl + backlit)) * ao;

  float dist = length(cameraPosition - vMeadowWorld);
  float fogT = 1.0 - exp(-dist * dist * fogDensity * fogDensity * 0.35);
  lit = mix(lit, fogCol, clamp(fogT, 0.0, 0.75));
  outColor = vec4(lit, 1.0);
}`;

const MEADOW_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct MeadowGrassOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) trample: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> MeadowGrassOut {
  var wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let t = clamp(a_uv.y, 0.0, 1.0);
  let hash = a_uv.x;

  let delta = abs(wp.xz - aura.u_stateExtent.xy);
  let halfExt = aura.u_stateExtent.z * 0.5;
  var trample = vec2<f32>(0.0, 0.0);
  var cutHeight: f32 = 1.0;
  if (delta.x < halfExt && delta.y < halfExt && aura.u_stateExtent.w > 0.0) {
    let suv = fract(wp.xz * aura.u_stateExtent.w);
    let st = textureSampleLevel(u_grassStateTexture, u_grassStateSampler, suv, 0.0);
    trample = clamp((st.rg * 255.0 - vec2<f32>(128.0)) / 127.0, vec2<f32>(-1.0), vec2<f32>(1.0));
    cutHeight = st.b;
  }

  let trampleMag = min(length(trample), 1.0);
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_grassTime * (1.9 + aura.u_windParams.z * 0.95);
  let gust = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 2.17 + wp.x * 0.34);
  let flutter = sin(aura.u_grassTime * 6.0 + hash * 47.1 + t * 2.5) * 0.055 * aura.u_windParams.z;
  let windLean = windDir * (aura.u_windParams.z * gust * 0.32 + flutter) * (1.0 - 0.75 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.52;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.26 + (1.0 - cutHeight) * 0.28) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: MeadowGrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const MEADOW_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vMeadowWorld: vec3<f32>,
  @location(1) vMeadowNormal: vec3<f32>,
  @location(2) vMeadowUv: vec2<f32>,
  @location(3) vMeadowTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vMeadowUv.y, 0.0, 1.0);
  let h = vMeadowUv.x;
  let rootCol = vec3<f32>(0.11, 0.24, 0.07);
  let tipCol = mix(vec3<f32>(0.30, 0.52, 0.16), vec3<f32>(0.52, 0.62, 0.22), fract(h * 9.31));
  var col = mix(rootCol, tipCol, smoothstep(0.0, 0.9, t));

  if (h > 0.87 && t > 0.56) {
    let petal = smoothstep(0.56, 0.82, t);
    let pick = fract(h * 41.9);
    let flowerCol = select(
      select(vec3<f32>(0.98, 0.95, 0.84), vec3<f32>(0.76, 0.52, 0.86), pick < 0.72),
      vec3<f32>(0.96, 0.80, 0.24),
      pick < 0.38
    );
    col = mix(col, flowerCol, petal);
  }

  let N = normalize(vMeadowNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vMeadowWorld);
  let ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  let backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.34;
  let ao = mix(0.45, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.70, vMeadowTrample);
  var lit = col * (aura.u_skyCol * 0.46 + aura.u_sunCol * (0.82 * ndotl + backlit)) * ao;

  let dist = length(aura.u_cameraPosition - vMeadowWorld);
  let fogT = 1.0 - exp(-dist * dist * aura.u_fogDensity * aura.u_fogDensity * 0.35);
  lit = mix(lit, aura.u_fogCol, clamp(fogT, 0.0, 0.75));
  return vec4<f32>(lit, 1.0);
}`;

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

const TREE_CACHE = new Map<string, { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec }>();

function cachedHillsideTree(species: "pine" | "aspen", seed: number): { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec } {
  const key = `${species}:${seed}`;
  let entry = TREE_CACHE.get(key);
  if (!entry) {
    const built = world.tree({ species, season: "autumn", wind: true, seed });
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
      })
    };
    TREE_CACHE.set(key, entry);
  }
  return entry;
}

/**
 * Procedural autumn pine & golden aspen hillside grove accents along the outer valley ridges
 * (`world.tree({ species: "pine" | "aspen", season: "autumn", wind: true })`, zero GLBs).
 */
export function buildHillsideGroveNodes(reducedMotion: boolean): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const pine = cachedHillsideTree("pine", 512);
  const aspen = cachedHillsideTree("aspen", 619);

  const pineSpots: readonly (readonly [number, number, number])[] = [
    [-64, 18, 1.05], [-68, 4, 1.15], [-62, -10, 0.98], [-48, 28, 1.12],
    [-22, 32, 1.08], [6, 34, 1.14], [34, 31, 1.10], [60, 22, 1.06],
    [66, 8, 1.16], [64, -8, 1.02]
  ];
  const aspenSpots: readonly (readonly [number, number, number])[] = [
    [-58, 24, 0.96], [-40, 26, 1.04], [-10, 30, 0.98], [20, 29, 1.02],
    [46, 26, 0.95], [56, 14, 1.06], [-54, -4, 0.92], [54, -12, 0.94]
  ];

  const toTransforms = (spots: readonly (readonly [number, number, number])[], salt: number): AuraTransformSpec[] =>
    spots.map(([x, z, sc], i) => ({
      position: [x, terrainHeight(x, z) - 0.16, z] as const,
      rotation: [0, hashDet(i * 17 + salt) * Math.PI * 2, 0] as const,
      scale: [sc, sc, sc] as const
    }));

  const pineTf = toTransforms(pineSpots, 7);
  const aspenTf = toTransforms(aspenSpots, 23);

  const barkMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.92, metallic: 0 });
  const leafMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.80, metallic: 0, doubleSided: true });
  const windOpt = reducedMotion ? undefined : { directionDeg: 32, strength: 0.34, gustStrength: 0.28, assetHeight: 7 };

  return [
    instances.custom(pine.trunk, { name: "hillside-pines-trunk", transforms: pineTf, material: barkMat, castShadow: false, receiveShadow: true }),
    instances.custom(pine.leaves, { name: "hillside-pines-leaves", transforms: pineTf, material: leafMat, castShadow: false, receiveShadow: true, ...(windOpt ? { wind: windOpt } : {}) }),
    instances.custom(aspen.trunk, { name: "hillside-aspens-trunk", transforms: aspenTf, material: barkMat, castShadow: false, receiveShadow: true }),
    instances.custom(aspen.leaves, { name: "hillside-aspens-leaves", transforms: aspenTf, material: leafMat, castShadow: false, receiveShadow: true, ...(windOpt ? { wind: windOpt } : {}) })
  ];
}

export interface MeadowInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  update(app: AuraApp, x: number, z: number, dirX: number, dirZ: number, moved: boolean, dt: number, time: number, daylight: DaylightFrame): void;
  reset(): void;
}

/**
 * Interactive 8,000-blade GPU highland meadow grass (`world.interactiveGrass`) stamped live by the walker's footsteps every frame.
 */
export function createMeadowInteractiveGrass(density = 1): MeadowInteractiveGrassRuntime {
  const count = Math.max(2000, Math.round(8000 * Math.max(0.4, Math.min(1, density))));
  const grass = world.interactiveGrass({
    id: "bellkeeper-meadow-grass",
    count,
    radius: 22,
    bladeHeight: [0.22, 0.48],
    wind: 0.65,
    wildflowers: true,
    interactive: true,
    heightAt: terrainHeight
  });

  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  let placed = 0;
  let attempt = 0;
  while (placed < count && attempt < count * 5) {
    const idx = attempt++;
    const cx = -54 + hashDet(idx * 3 + 1) * 108;
    const cz = -13 + hashDet(idx * 3 + 2) * 35;
    const gy = terrainHeight(cx, cz);
    if (gy < SEA_LEVEL + 0.35) continue;
    if (Math.abs(cz - pathZ(cx)) < 1.35) continue;
    if (streamInfo(cx, cz).dist < 1.65) continue;

    const yaw = hashDet(idx * 5 + 3) * Math.PI * 2;
    const hHash = hashDet(idx * 7 + 4);
    const height = 0.22 + hHash * 0.26;
    const halfW = 0.036 + hashDet(idx * 11 + 5) * 0.022;
    const curve = 0.05 + hashDet(idx * 13 + 6) * 0.08;
    const rightX = Math.cos(yaw);
    const rightZ = Math.sin(yaw);
    const leanX = -rightZ * curve;
    const leanZ = rightX * curve;
    const nLen = Math.hypot(-rightZ, 0.45, rightX) || 1;
    const nx = -rightZ / nLen;
    const ny = 0.45 / nLen;
    const nz = rightX / nLen;

    const vBase = placed * 5;
    const pOff = vBase * 3;
    const uOff = vBase * 2;
    const iOff = placed * 9;

    positions[pOff] = cx - rightX * halfW;
    positions[pOff + 1] = gy - 0.02;
    positions[pOff + 2] = cz - rightZ * halfW;

    positions[pOff + 3] = cx + rightX * halfW;
    positions[pOff + 4] = gy - 0.02;
    positions[pOff + 5] = cz + rightZ * halfW;

    positions[pOff + 6] = cx - rightX * (halfW * 0.58) + leanX * 0.35;
    positions[pOff + 7] = gy + height * 0.52;
    positions[pOff + 8] = cz - rightZ * (halfW * 0.58) + leanZ * 0.35;

    positions[pOff + 9] = cx + rightX * (halfW * 0.58) + leanX * 0.35;
    positions[pOff + 10] = gy + height * 0.52;
    positions[pOff + 11] = cz + rightZ * (halfW * 0.58) + leanZ * 0.35;

    positions[pOff + 12] = cx + leanX;
    positions[pOff + 13] = gy + height;
    positions[pOff + 14] = cz + leanZ;

    for (let k = 0; k < 5; k++) {
      normals[pOff + k * 3] = nx;
      normals[pOff + k * 3 + 1] = ny;
      normals[pOff + k * 3 + 2] = nz;
    }

    uvs[uOff] = hHash; uvs[uOff + 1] = 0;
    uvs[uOff + 2] = hHash; uvs[uOff + 3] = 0;
    uvs[uOff + 4] = hHash; uvs[uOff + 5] = 0.52;
    uvs[uOff + 6] = hHash; uvs[uOff + 7] = 0.52;
    uvs[uOff + 8] = hHash; uvs[uOff + 9] = 1.0;

    indices[iOff] = vBase; indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
    indices[iOff + 3] = vBase + 1; indices[iOff + 4] = vBase + 3; indices[iOff + 5] = vBase + 2;
    indices[iOff + 6] = vBase + 2; indices[iOff + 7] = vBase + 3; indices[iOff + 8] = vBase + 4;
    placed++;
  }

  const bladeSpec = geometry.define({
    positions: placed === count ? positions : positions.subarray(0, placed * 15),
    normals: placed === count ? normals : normals.subarray(0, placed * 15),
    uvs: placed === count ? uvs : uvs.subarray(0, placed * 10),
    indices: placed === count ? indices : indices.subarray(0, placed * 9)
  });

  const stateTex = texture.data({
    data: grass.handle.state.data,
    width: grass.handle.state.resolution,
    height: grass.handle.state.resolution,
    colorSpace: "linear"
  });
  stateTex.wrapS = "repeat";
  stateTex.wrapT = "repeat";
  stateTex.minFilter = "linear";
  stateTex.magFilter = "linear";

  const nodeId = "meadow-interactive-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: MEADOW_GRASS_VERTEX_GLSL, fragment: MEADOW_GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: MEADOW_GRASS_VERTEX_WGSL, fragment: MEADOW_GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.95, 0.31, 0.65, 0.14] },
          grassTime: { type: "f32", value: 0 },
          sunDir: { type: "vec3", value: [-0.468, 0.802, 0.374] },
          sunCol: { type: "vec3", value: [1.0, 0.88, 0.65] },
          skyCol: { type: "vec3", value: [0.75, 0.88, 0.72] },
          fogCol: { type: "vec3", value: [0.46, 0.66, 0.62] },
          fogDensity: { type: "f32", value: 0.001 }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    grass,
    update(app, x, z, dirX, dirZ, moved, dt, time, daylight) {
      grass.stamp(x, z, moved ? 0.95 : 0.68, dirX, dirZ, moved ? 0.92 : 0.42);
      grass.step(Math.max(0, Math.min(0.1, dt)), [x, z]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      const handle = app.nodes.get(nodeId);
      if (handle) {
        handle.setUniform?.("grassTime", time);
        handle.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
        handle.setUniform?.("sunDir", daylight.sunDir);
        handle.setUniform?.("sunCol", daylight.sunColor);
        handle.setUniform?.("skyCol", daylight.hemiSky);
        handle.setUniform?.("fogCol", daylight.fogColor);
        handle.setUniform?.("fogDensity", daylight.fogDensity);
      }
    },
    reset() {
      grass.handle.state.reset(true);
      stateTex.needsUpdate = true;
    }
  };
}
