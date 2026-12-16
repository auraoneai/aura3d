/**
 * Ramayan Wave-3 nature activation:
 * - Procedural oak & palm groves (`world.tree`) lowered to zero-GLB instanced meshes
 * - Touch-reactive GPU meadow grass (`world.interactiveGrass`, 6,000 blades in 1 draw)
 *   reading the live toroidal RGBA8 ground-memory texture on both WebGL2 (GLSL 300 es) and WebGPU (WGSL).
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
import {
  VALLEY_LANDMARKS,
  isOnValleyFord,
  valleyHeight,
  valleyRiverCenterX,
  valleyRiverHalfWidth
} from "../terrain";

const GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vGrassWorld;
out vec3 vGrassNormal;
out vec2 vGrassUv;
out float vGrassTrample;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = clamp(uv.y, 0.0, 1.0);
  float hash = uv.x;

  // Toroidal RGBA8 ground-memory lookup (world.interactiveGrass state)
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
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.8 + windParams.z * 0.9);
  float gust = 0.55 + 0.45 * sin(gustPhase) + 0.22 * sin(gustPhase * 2.1 + wp.x * 0.37);
  float flutter = sin(grassTime * 5.6 + hash * 41.3 + t * 2.4) * 0.05 * windParams.z;
  vec2 windLean = windDir * (windParams.z * gust * 0.28 + flutter) * (1.0 - 0.72 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.46;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.24 + (1.0 - cutHeight) * 0.28) * t;

  vGrassWorld = wp.xyz;
  vGrassNormal = normalize(normalMatrix * normal);
  vGrassUv = uv;
  vGrassTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vGrassWorld;
in vec3 vGrassNormal;
in vec2 vGrassUv;
in float vGrassTrample;
out vec4 outColor;

void main() {
  float t = clamp(vGrassUv.y, 0.0, 1.0);
  float h = vGrassUv.x;
  vec3 rootCol = vec3(0.08, 0.22, 0.05);
  vec3 tipCol = mix(vec3(0.26, 0.56, 0.11), vec3(0.42, 0.64, 0.14), fract(h * 7.13));
  vec3 col = mix(rootCol, tipCol, smoothstep(0.0, 0.92, t));

  // Wildflower petal tips (marigold saffron, hibiscus coral, sunlit cream)
  if (h > 0.88 && t > 0.58) {
    float petal = smoothstep(0.58, 0.82, t);
    float pick = fract(h * 37.7);
    vec3 flowerCol = pick < 0.45
      ? vec3(0.95, 0.62, 0.08)
      : (pick < 0.78 ? vec3(0.92, 0.28, 0.18) : vec3(0.98, 0.92, 0.74));
    col = mix(col, flowerCol, petal);
  }

  vec3 N = normalize(vGrassNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vGrassWorld);
  float ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  float backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.36;
  float ao = mix(0.42, 1.0, smoothstep(0.0, 0.75, t)) * mix(1.0, 0.72, vGrassTrample);
  vec3 lit = col * (skyColor * 0.42 + sunColor * (0.78 * ndotl + backlit)) * ao;
  outColor = vec4(lit, 1.0);
}`;

const GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct GrassVertexOut {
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
) -> GrassVertexOut {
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
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_grassTime * (1.8 + aura.u_windParams.z * 0.9);
  let gust = 0.55 + 0.45 * sin(gustPhase) + 0.22 * sin(gustPhase * 2.1 + wp.x * 0.37);
  let flutter = sin(aura.u_grassTime * 5.6 + hash * 41.3 + t * 2.4) * 0.05 * aura.u_windParams.z;
  let windLean = windDir * (aura.u_windParams.z * gust * 0.28 + flutter) * (1.0 - 0.72 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.46;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.24 + (1.0 - cutHeight) * 0.28) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: GrassVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vGrassWorld: vec3<f32>,
  @location(1) vGrassNormal: vec3<f32>,
  @location(2) vGrassUv: vec2<f32>,
  @location(3) vGrassTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vGrassUv.y, 0.0, 1.0);
  let h = vGrassUv.x;
  let rootCol = vec3<f32>(0.08, 0.22, 0.05);
  let tipCol = mix(vec3<f32>(0.26, 0.56, 0.11), vec3<f32>(0.42, 0.64, 0.14), fract(h * 7.13));
  var col = mix(rootCol, tipCol, smoothstep(0.0, 0.92, t));

  if (h > 0.88 && t > 0.58) {
    let petal = smoothstep(0.58, 0.82, t);
    let pick = fract(h * 37.7);
    let flowerCol = select(
      select(vec3<f32>(0.98, 0.92, 0.74), vec3<f32>(0.92, 0.28, 0.18), pick < 0.78),
      vec3<f32>(0.95, 0.62, 0.08),
      pick < 0.45
    );
    col = mix(col, flowerCol, petal);
  }

  let N = normalize(vGrassNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vGrassWorld);
  let ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  let backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.36;
  let ao = mix(0.42, 1.0, smoothstep(0.0, 0.75, t)) * mix(1.0, 0.72, vGrassTrample);
  let lit = col * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.78 * ndotl + backlit)) * ao;
  return vec4<f32>(lit, 1.0);
}`;

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export interface ValleyInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  update(app: AuraApp, heroX: number, heroZ: number, vx: number, vz: number, t: number): void;
}

const GROVE_CACHE = new Map<string, { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec }>();

function cachedTreeSpecs(species: "oak" | "palm", seed: number): { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec } {
  const key = `${species}:${seed}`;
  let entry = GROVE_CACHE.get(key);
  if (!entry) {
    const built = world.tree({ species, season: "summer", wind: true, seed });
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
    GROVE_CACHE.set(key, entry);
  }
  return entry;
}

/**
 * Subtle procedural oak & palm grove framing along the sunlit Deccan valley rim & river edge
 * (zero GLB downloads; built with `world.tree({ species: "oak" | "palm", season: "summer", wind: true })`).
 */
export function buildValleyProceduralGroveNodes(): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const oak = cachedTreeSpecs("oak", 301);
  const palm = cachedTreeSpecs("palm", 407);

  const oakSpots: readonly (readonly [number, number, number])[] = [
    [-34, -30, 1.12], [-42, -14, 1.24], [-38, 12, 1.16], [-32, 34, 1.08],
    [-16, 46, 1.18], [18, 44, 1.14], [38, 28, 1.22], [44, 4, 1.16],
    [40, -24, 1.12], [28, -38, 1.05]
  ];
  const palmSpots: readonly (readonly [number, number, number])[] = [
    [23.5, -24, 0.94], [26.2, -6, 1.02], [24.8, 10, 0.96], [28.0, 22, 1.06],
    [4.6, 26, 0.92], [3.2, -4, 0.88], [21.5, -34, 0.98], [-24, -36, 0.96]
  ];

  const toTransforms = (spots: readonly (readonly [number, number, number])[], salt: number): AuraTransformSpec[] =>
    spots.map(([x, z, sc], i) => ({
      position: [x, valleyHeight(x, z) - 0.18, z] as const,
      rotation: [0, hashDet(i * 13 + salt) * Math.PI * 2, 0] as const,
      scale: [sc, sc, sc] as const
    }));

  const oakTf = toTransforms(oakSpots, 11);
  const palmTf = toTransforms(palmSpots, 29);

  const barkMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.92, metallic: 0 });
  const leafMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.78, metallic: 0, doubleSided: true });

  return [
    instances.custom(oak.trunk, { name: "valley-proc-oaks-trunk", transforms: oakTf, material: barkMat, castShadow: true, receiveShadow: true }),
    instances.custom(oak.leaves, { name: "valley-proc-oaks-leaves", transforms: oakTf, material: leafMat, castShadow: true, receiveShadow: true, wind: { directionDeg: 35, strength: 0.32, gustStrength: 0.25, assetHeight: 6 } }),
    instances.custom(palm.trunk, { name: "valley-proc-palms-trunk", transforms: palmTf, material: barkMat, castShadow: true, receiveShadow: true }),
    instances.custom(palm.leaves, { name: "valley-proc-palms-leaves", transforms: palmTf, material: leafMat, castShadow: true, receiveShadow: true, wind: { directionDeg: 35, strength: 0.44, gustStrength: 0.32, assetHeight: 7 } })
  ];
}

/**
 * Interactive 6,000-blade GPU grass field (`world.interactiveGrass`) stamped live by the hero prince's footsteps.
 */
export function createValleyInteractiveGrass(): ValleyInteractiveGrassRuntime {
  const count = 6000;
  const radius = 18;
  const grass = world.interactiveGrass({
    id: "ramayan-valley-grass",
    count,
    radius,
    bladeHeight: [0.22, 0.46],
    wind: 0.55,
    wildflowers: true,
    interactive: true,
    heightAt: valleyHeight
  });

  const [kx, , kz] = VALLEY_LANDMARKS.spawn;
  const [hx, , hz] = VALLEY_LANDMARKS.hut;
  const [sgx, , sgz] = VALLEY_LANDMARKS.sage;

  // 5 verts, 3 tris per curved grass blade -> 1 GPU draw call for all 6,000 blades.
  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  let placed = 0;
  let attempt = 0;
  while (placed < count && attempt < count * 5) {
    const idx = attempt++;
    const r = Math.sqrt(hashDet(idx * 3 + 1)) * 38 + 4.4;
    const a = hashDet(idx * 3 + 2) * Math.PI * 2;
    const cx = -1.5 + Math.cos(a) * r;
    const cz = -12.0 + Math.sin(a) * r;
    const rx = valleyRiverCenterX(cz);
    if (Math.abs(cx - rx) < valleyRiverHalfWidth(cz) + 1.25 && !isOnValleyFord(cx, cz)) continue;
    if (Math.hypot(cx - kx, cz - kz) < 5.0) continue;
    if (Math.hypot(cx - hx, cz - hz) < 3.6) continue;
    if (Math.hypot(cx - sgx, cz - sgz) < 2.2) continue;
    if (Math.abs(cx) < 2.0 && cz > -23 && cz < 38) continue;

    const gy = valleyHeight(cx, cz);
    if (gy > 4.6) continue;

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

    // 0: root-left, 1: root-right, 2: mid-left, 3: mid-right, 4: tip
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

  const nodeId = "valley-interactive-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: GRASS_VERTEX_GLSL, fragment: GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: GRASS_VERTEX_WGSL, fragment: GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.95, 0.31, 0.55, 0.14] },
          grassTime: { type: "f32", value: 0 },
          sunDir: { type: "vec3", value: [0.42, 0.72, 0.55] },
          sunColor: { type: "color3", value: [1.0, 0.92, 0.72] },
          skyColor: { type: "color3", value: [0.55, 0.76, 0.98] }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  let lastT = -1;
  return {
    nodeId,
    node,
    grass,
    update(app, heroX, heroZ, vx, vz, t) {
      const dt = lastT < 0 ? 1 / 60 : Math.max(0, Math.min(0.1, t - lastT));
      lastT = t;
      const speed = Math.hypot(vx, vz);
      if (speed > 0.2) {
        grass.stamp(heroX, heroZ, 0.95, vx / speed, vz / speed, Math.min(1, 0.45 + speed * 0.12));
      } else {
        grass.stamp(heroX, heroZ, 0.62, 0, 0, 0.35);
      }
      grass.step(dt, [heroX, heroZ]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      const handle = app.nodes.get(nodeId);
      handle?.setUniform?.("grassTime", t);
      handle?.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
    }
  };
}
