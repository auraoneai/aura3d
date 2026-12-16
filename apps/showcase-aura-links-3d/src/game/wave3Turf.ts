/**
 * Postcard Golf (Aura Links 3D) Wave-3 turf & perimeter nature activation:
 * - Touch-reactive 6,000-blade GPU rough/fringe grass (`world.interactiveGrass`) reacting live to rolling golf-ball `stamp(x, z, ...)` trails
 * - Procedural summer pine & oak perimeter trees (`world.tree`) with zero external GLBs.
 */
import {
  geometry,
  instances,
  material,
  texture,
  world,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import type { CourseSpec, HoleSpec, HoleTerrain } from "./types";

const TURF_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vTurfWorld;
out vec3 vTurfNormal;
out vec2 vTurfUv;
out float vTurfTrample;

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
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.7 + windParams.z * 0.85);
  float gust = 0.55 + 0.45 * sin(gustPhase) + 0.2 * sin(gustPhase * 2.05 + wp.x * 0.3);
  float flutter = sin(grassTime * 5.2 + hash * 39.7 + t * 2.3) * 0.04 * windParams.z;
  vec2 windLean = windDir * (windParams.z * gust * 0.22 + flutter) * (1.0 - 0.8 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.44;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.2 + (1.0 - cutHeight) * 0.24) * t;

  vTurfWorld = wp.xyz;
  vTurfNormal = normalize(normalMatrix * normal);
  vTurfUv = uv;
  vTurfTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const TURF_GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vTurfWorld;
in vec3 vTurfNormal;
in vec2 vTurfUv;
in float vTurfTrample;
out vec4 outColor;

void main() {
  float t = clamp(vTurfUv.y, 0.0, 1.0);
  float h = vTurfUv.x;
  vec3 col = mix(rootColor, mix(tipColor, tipColor * 1.18, fract(h * 7.3)), smoothstep(0.0, 0.9, t));
  vec3 N = normalize(vTurfNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vTurfWorld);
  float ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  float backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.28;
  float ao = mix(0.46, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.68, vTurfTrample);
  vec3 lit = col * (skyColor * 0.44 + sunColor * (0.78 * ndotl + backlit)) * ao;
  outColor = vec4(lit, 1.0);
}`;

const TURF_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct TurfGrassOut {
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
) -> TurfGrassOut {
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
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_grassTime * (1.7 + aura.u_windParams.z * 0.85);
  let gust = 0.55 + 0.45 * sin(gustPhase) + 0.2 * sin(gustPhase * 2.05 + wp.x * 0.3);
  let flutter = sin(aura.u_grassTime * 5.2 + hash * 39.7 + t * 2.3) * 0.04 * aura.u_windParams.z;
  let windLean = windDir * (aura.u_windParams.z * gust * 0.22 + flutter) * (1.0 - 0.8 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.44;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.2 + (1.0 - cutHeight) * 0.24) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: TurfGrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const TURF_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vTurfWorld: vec3<f32>,
  @location(1) vTurfNormal: vec3<f32>,
  @location(2) vTurfUv: vec2<f32>,
  @location(3) vTurfTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vTurfUv.y, 0.0, 1.0);
  let h = vTurfUv.x;
  let col = mix(aura.u_rootColor, mix(aura.u_tipColor, aura.u_tipColor * 1.18, fract(h * 7.3)), smoothstep(0.0, 0.9, t));
  let N = normalize(vTurfNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vTurfWorld);
  let ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  let backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.28;
  let ao = mix(0.46, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.68, vTurfTrample);
  let lit = col * (aura.u_skyColor * 0.44 + aura.u_sunColor * (0.78 * ndotl + backlit)) * ao;
  return vec4<f32>(lit, 1.0);
}`;

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hexLinear(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  const n = parseInt(raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw, 16) || 0x4b7838;
  const ch = (shift: number) => {
    const s = ((n >> shift) & 255) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [ch(16), ch(8), ch(0)];
}

const PERIMETER_TREE_CACHE = new Map<string, { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec }>();

function cachedPerimeterTree(species: "pine" | "oak", seed: number): { readonly trunk: AuraCustomGeometrySpec; readonly leaves: AuraCustomGeometrySpec } {
  const key = `${species}:${seed}`;
  let entry = PERIMETER_TREE_CACHE.get(key);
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
    PERIMETER_TREE_CACHE.set(key, entry);
  }
  return entry;
}

function isGrassyTheme(theme: CourseSpec["dressing"]["theme"]): boolean {
  return theme === "dunes" || theme === "parkland" || theme === "alpine" || theme === "nightCity";
}

/**
 * Procedural summer pine & oak perimeter trees (`world.tree({ species: "pine" | "oak", season: "summer" })`)
 * framing the outer rough boundary, well clear of tee, green, fairways, and all shot corridors.
 */
export function buildCoursePerimeterTreeNodes(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  reducedMotion: boolean
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  if (!isGrassyTheme(course.dressing.theme)) return [];
  const pine = cachedPerimeterTree("pine", 701);
  const oak = cachedPerimeterTree("oak", 733);

  const pineTf: AuraTransformSpec[] = [];
  const oakTf: AuraTransformSpec[] = [];
  const path = hole.layout.path;
  const fairHalf = hole.layout.fairwayWidth * 0.5;
  const [tx, , tz] = terrain.tee;
  const [cx, , cz] = terrain.cup;

  for (let i = 0; i < 18; i++) {
    const frac = (i + 0.5) / 18;
    const pIdx = Math.min(path.length - 1, Math.floor(frac * path.length));
    const pt = path[pIdx] ?? [0, hole.lengthM * frac];
    const side = i % 2 === 0 ? -1 : 1;
    const lateral = fairHalf + 20 + hashDet(i * 11 + hole.number * 7) * 14;
    const x = Math.max(terrain.bounds.minX + 6, Math.min(terrain.bounds.maxX - 6, pt[0] + side * lateral));
    const z = Math.max(terrain.bounds.minZ + 6, Math.min(terrain.bounds.maxZ - 6, pt[1] + (hashDet(i * 13 + 3) - 0.5) * 10));
    if (Math.hypot(x - tx, z - tz) < 16 || Math.hypot(x - cx, z - cz) < hole.layout.greenRadius + 16) continue;
    const zone = terrain.zone(x, z);
    if (zone !== "rough") continue;

    const sc = 0.92 + hashDet(i * 19 + hole.number) * 0.42;
    const tf: AuraTransformSpec = {
      position: [x, terrain.height(x, z) - 0.22, z],
      rotation: [0, hashDet(i * 23 + 5) * Math.PI * 2, 0],
      scale: [sc, sc, sc]
    };
    if (i % 3 === 0) oakTf.push(tf);
    else pineTf.push(tf);
  }

  const barkMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.92, metallic: 0 });
  const leafMat = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.78, metallic: 0, doubleSided: true });
  const windOpt = reducedMotion ? undefined : { directionDeg: 35, strength: 0.26, gustStrength: 0.22, assetHeight: 7 };

  const out: AuraNodeBuilder<AuraSceneNode>[] = [];
  if (pineTf.length > 0) {
    out.push(
      instances.custom(pine.trunk, { name: "perimeter-pines-trunk", transforms: pineTf, material: barkMat, castShadow: false, receiveShadow: true }),
      instances.custom(pine.leaves, { name: "perimeter-pines-leaves", transforms: pineTf, material: leafMat, castShadow: false, receiveShadow: true, ...(windOpt ? { wind: windOpt } : {}) })
    );
  }
  if (oakTf.length > 0) {
    out.push(
      instances.custom(oak.trunk, { name: "perimeter-oaks-trunk", transforms: oakTf, material: barkMat, castShadow: false, receiveShadow: true }),
      instances.custom(oak.leaves, { name: "perimeter-oaks-leaves", transforms: oakTf, material: leafMat, castShadow: false, receiveShadow: true, ...(windOpt ? { wind: windOpt } : {}) })
    );
  }
  return out;
}

export interface CourseInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  stampBall(x: number, z: number, vx: number, vz: number, heightAboveGround: number): void;
  update(dt: number, focusX: number, focusZ: number, timeSec: number, handle: { setUniform?(name: string, value: number | readonly number[]): unknown } | null): void;
}

/**
 * Interactive 6,000-blade GPU rough & fringe grass (`world.interactiveGrass({ count: 6000, radius: 20, wind: 0.45, interactive: true })`)
 * reacting to rolling golf-ball `stamp(x, z, ...)` trails.
 */
export function createCourseInteractiveGrass(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  reducedMotion: boolean
): CourseInteractiveGrassRuntime | null {
  if (!isGrassyTheme(course.dressing.theme)) return null;

  const count = 6000;
  const grass = world.interactiveGrass({
    id: `links-grass-${course.id}-${hole.number}`,
    count,
    radius: 20,
    bladeHeight: [0.14, 0.30],
    wind: reducedMotion ? 0 : 0.45,
    wildflowers: false,
    interactive: true,
    heightAt: (x, z) => terrain.height(x, z)
  });

  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  const path = hole.layout.path;
  const fairHalf = hole.layout.fairwayWidth * 0.5;
  let placed = 0;
  let attempt = 0;
  while (placed < count && attempt < count * 5) {
    const idx = attempt++;
    const pFrac = hashDet(idx * 3 + 1 + hole.number * 17);
    const pIdx = Math.min(path.length - 1, Math.floor(pFrac * path.length));
    const pt = path[pIdx] ?? [0, hole.lengthM * pFrac];
    const side = hashDet(idx * 5 + 2) < 0.5 ? -1 : 1;
    const spread = fairHalf * 0.72 + Math.sqrt(hashDet(idx * 7 + 3)) * 18;
    const cx = pt[0] + side * spread;
    const cz = pt[1] + (hashDet(idx * 11 + 4) - 0.5) * 26;
    if (cx < terrain.bounds.minX + 2 || cx > terrain.bounds.maxX - 2 || cz < terrain.bounds.minZ + 2 || cz > terrain.bounds.maxZ - 2) continue;

    const zone = terrain.zone(cx, cz);
    if (zone !== "rough") continue;
    const gy = terrain.height(cx, cz);

    const yaw = hashDet(idx * 13 + 5) * Math.PI * 2;
    const hHash = hashDet(idx * 17 + 6);
    const height = 0.14 + hHash * 0.17;
    const halfW = 0.03 + hashDet(idx * 19 + 7) * 0.018;
    const curve = 0.03 + hashDet(idx * 23 + 8) * 0.05;
    const rightX = Math.cos(yaw);
    const rightZ = Math.sin(yaw);
    const leanX = -rightZ * curve;
    const leanZ = rightX * curve;
    const nLen = Math.hypot(-rightZ, 0.5, rightX) || 1;
    const nx = -rightZ / nLen;
    const ny = 0.5 / nLen;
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

  const tipCol = hexLinear(course.palette.rough);
  const rootCol: [number, number, number] = [tipCol[0] * 0.42, tipCol[1] * 0.48, tipCol[2] * 0.36];
  const nodeId = "course-interactive-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: TURF_GRASS_VERTEX_GLSL, fragment: TURF_GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: TURF_GRASS_VERTEX_WGSL, fragment: TURF_GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.92, 0.38, reducedMotion ? 0 : 0.45, 0.14] },
          grassTime: { type: "f32", value: 0 },
          rootColor: { type: "color3", value: rootCol },
          tipColor: { type: "color3", value: tipCol },
          sunDir: { type: "vec3", value: [0.46, 0.74, 0.49] },
          sunColor: { type: "color3", value: [1.0, 0.96, 0.88] },
          skyColor: { type: "color3", value: [0.62, 0.78, 0.96] }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    grass,
    stampBall(x, z, vx, vz, heightAboveGround) {
      if (heightAboveGround > 0.45) return;
      const spd = Math.hypot(vx, vz);
      const dirX = spd > 1e-3 ? vx / spd : 0;
      const dirZ = spd > 1e-3 ? vz / spd : 0;
      const strength = Math.max(0.45, Math.min(1.0, 0.45 + spd * 0.08));
      grass.stamp(x, z, 0.78, dirX, dirZ, strength);
    },
    update(dt, focusX, focusZ, timeSec, handle) {
      grass.step(Math.max(0, Math.min(0.1, dt)), [focusX, focusZ]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      handle?.setUniform?.("grassTime", timeSec);
      handle?.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
    }
  };
}
