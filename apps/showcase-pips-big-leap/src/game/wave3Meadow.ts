/**
 * Pip's Big Leap Wave-3 meadow & sky activation:
 * - Touch-reactive 5,000-blade GPU meadow & millpond-rim grass (`world.interactiveGrass`) with wildflowers,
 *   reading the live toroidal RGBA8 ground-memory texture on both WebGL2 (GLSL 300 es) and WebGPU (WGSL).
 * - Additive procedural painted cumulus sky dome (`sky.stylised({ hour: 15.5, weather: "fair", coverage: 0.42 })`).
 */
import {
  geometry,
  material,
  sky,
  texture,
  world,
  type AuraNodeBuilder,
  type AuraSceneNode
} from "@aura3d/engine";
import type { WorldId, WorldSpec } from "./types.js";

const PBL_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vPblWorld;
out vec3 vPblNormal;
out vec2 vPblUv;
out float vPblTrample;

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
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.8 + windParams.z * 0.9);
  float gust = 0.55 + 0.45 * sin(gustPhase) + 0.2 * sin(gustPhase * 2.1 + wp.x * 0.35);
  float flutter = sin(grassTime * 5.4 + hash * 43.7 + t * 2.3) * 0.045 * windParams.z;
  vec2 windLean = windDir * (windParams.z * gust * 0.24 + flutter) * (1.0 - 0.78 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.42;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.2 + (1.0 - cutHeight) * 0.24) * t;

  vPblWorld = wp.xyz;
  vPblNormal = normalize(normalMatrix * normal);
  vPblUv = uv;
  vPblTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const PBL_GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vPblWorld;
in vec3 vPblNormal;
in vec2 vPblUv;
in float vPblTrample;
out vec4 outColor;

void main() {
  float t = clamp(vPblUv.y, 0.0, 1.0);
  float h = vPblUv.x;
  vec3 rootCol = vec3(0.09, 0.24, 0.06);
  vec3 tipCol = mix(vec3(0.24, 0.52, 0.12), vec3(0.38, 0.62, 0.17), fract(h * 8.17));
  vec3 col = mix(rootCol, tipCol, smoothstep(0.0, 0.9, t));

  // Storybook meadow wildflowers (daisy cream, clover rose, bluebell — keeps sun-seed gold reserved!)
  if (h > 0.86 && t > 0.56) {
    float petal = smoothstep(0.56, 0.82, t);
    float pick = fract(h * 33.1);
    vec3 flowerCol = pick < 0.42
      ? vec3(0.96, 0.93, 0.84)
      : (pick < 0.74 ? vec3(0.88, 0.38, 0.46) : vec3(0.56, 0.72, 0.96));
    col = mix(col, flowerCol, petal);
  }

  vec3 N = normalize(vPblNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vPblWorld);
  float ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  float backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.32;
  float ao = mix(0.46, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.70, vPblTrample);
  vec3 lit = col * (skyColor * 0.45 + sunColor * (0.78 * ndotl + backlit)) * ao;
  outColor = vec4(lit, 1.0);
}`;

const PBL_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct PblGrassOut {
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
) -> PblGrassOut {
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
  let gust = 0.55 + 0.45 * sin(gustPhase) + 0.2 * sin(gustPhase * 2.1 + wp.x * 0.35);
  let flutter = sin(aura.u_grassTime * 5.4 + hash * 43.7 + t * 2.3) * 0.045 * aura.u_windParams.z;
  let windLean = windDir * (aura.u_windParams.z * gust * 0.24 + flutter) * (1.0 - 0.78 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.42;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.2 + (1.0 - cutHeight) * 0.24) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: PblGrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const PBL_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vPblWorld: vec3<f32>,
  @location(1) vPblNormal: vec3<f32>,
  @location(2) vPblUv: vec2<f32>,
  @location(3) vPblTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vPblUv.y, 0.0, 1.0);
  let h = vPblUv.x;
  let rootCol = vec3<f32>(0.09, 0.24, 0.06);
  let tipCol = mix(vec3<f32>(0.24, 0.52, 0.12), vec3<f32>(0.38, 0.62, 0.17), fract(h * 8.17));
  var col = mix(rootCol, tipCol, smoothstep(0.0, 0.9, t));

  if (h > 0.86 && t > 0.56) {
    let petal = smoothstep(0.56, 0.82, t);
    let pick = fract(h * 33.1);
    let flowerCol = select(
      select(vec3<f32>(0.56, 0.72, 0.96), vec3<f32>(0.88, 0.38, 0.46), pick < 0.74),
      vec3<f32>(0.96, 0.93, 0.84),
      pick < 0.42
    );
    col = mix(col, flowerCol, petal);
  }

  let N = normalize(vPblNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vPblWorld);
  let ndotl = abs(dot(N, L)) * 0.55 + 0.45;
  let backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.32;
  let ao = mix(0.46, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.70, vPblTrample);
  let lit = col * (aura.u_skyColor * 0.45 + aura.u_sunColor * (0.78 * ndotl + backlit)) * ao;
  return vec4<f32>(lit, 1.0);
}`;

const MEADOW_WORLDS: ReadonlySet<WorldId> = new Set(["academy", "w1", "w2", "w3"]);

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Additive zero-asset painted cumulus sky dome (`sky.stylised({ hour: 15.5, weather: "fair", coverage: 0.42 })`).
 * Emits a `kind: "primitive"` dome (never `kind: "sky"`), keeping world swaps & PBL-E4 100% safe.
 */
export function buildMeadowStylisedSkyNode(worldId: WorldId): AuraNodeBuilder<AuraSceneNode> | null {
  if (!MEADOW_WORLDS.has(worldId)) return null;
  const hour = worldId === "w2" ? 16.4 : 15.5;
  return sky.stylised({
    name: "pbl-stylised-sky",
    hour,
    weather: "fair",
    coverage: 0.42
  });
}

export interface PblInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  update(
    dt: number,
    px: number,
    pz: number,
    vx: number,
    vz: number,
    grounded: boolean,
    timeSec: number,
    handle: { setUniform?(name: string, value: number | readonly number[]): unknown } | null
  ): void;
}

/**
 * Interactive 5,000-blade GPU meadow & millpond-rim grass (`world.interactiveGrass({ count: 5000, radius: 16, wildflowers: true, interactive: true })`).
 */
export function createMeadowInteractiveGrass(
  spec: WorldSpec,
  motionScale: number
): PblInteractiveGrassRuntime | null {
  if (!MEADOW_WORLDS.has(spec.id)) return null;

  const grassPlats = spec.platforms.filter(
    (p) => !p.mover && !p.timed && (p.kind === "grass" || p.kind === "earth" || p.kind === "leaf")
  );
  const rimPlats = grassPlats.length > 0
    ? grassPlats
    : spec.platforms.filter((p) => !p.mover && !p.timed && (p.kind === "dock" || p.kind === "wood"));
  if (rimPlats.length === 0) return null;

  const rimOnly = grassPlats.length === 0;
  const count = 5000;
  const grass = world.interactiveGrass({
    id: `pbl-grass-${spec.id}`,
    count,
    radius: 16,
    bladeHeight: [0.16, 0.34],
    wind: 0.48 * motionScale,
    wildflowers: true,
    interactive: true,
    heightAt: (x, z) => {
      for (const p of rimPlats) {
        if (Math.abs(x - p.x) <= p.w * 0.5 && Math.abs(z - p.z) <= p.d * 0.5) return p.y;
      }
      return 0;
    }
  });

  const areas = rimPlats.map((p) => Math.max(0.5, p.w * p.d));
  const totalArea = areas.reduce((a, b) => a + b, 0);
  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  let placed = 0;
  for (let pIdx = 0; pIdx < rimPlats.length && placed < count; pIdx++) {
    const plat = rimPlats[pIdx]!;
    const share = pIdx === rimPlats.length - 1
      ? count - placed
      : Math.max(1, Math.round((areas[pIdx]! / totalArea) * count));
    const marginX = Math.min(0.32, plat.w * 0.08);
    const marginZ = Math.min(0.32, plat.d * 0.08);
    const spanX = Math.max(0.2, plat.w - marginX * 2);
    const spanZ = Math.max(0.2, plat.d - marginZ * 2);

    for (let i = 0; i < share && placed < count; i++) {
      const seed = (pIdx + 1) * 997 + i * 17 + spec.order * 131;
      // On dock/wharf millpond platforms, cluster lush grass & wildflowers along the outer bank rim; on meadow platforms, fill across the grass!
      const u = hashDet(seed + 1);
      const v = hashDet(seed + 2);
      let cx: number;
      let cz: number;
      if (rimOnly) {
        const edge = i % 4;
        const inset = 0.05 + hashDet(seed + 7) * 0.22;
        if (edge === 0) { cx = plat.x - spanX * 0.5 + inset; cz = plat.z + (v - 0.5) * spanZ; }
        else if (edge === 1) { cx = plat.x + spanX * 0.5 - inset; cz = plat.z + (v - 0.5) * spanZ; }
        else if (edge === 2) { cx = plat.x + (u - 0.5) * spanX; cz = plat.z - spanZ * 0.5 + inset; }
        else { cx = plat.x + (u - 0.5) * spanX; cz = plat.z + spanZ * 0.5 - inset; }
      } else {
        cx = plat.x + (u - 0.5) * spanX;
        cz = plat.z + (v - 0.5) * spanZ;
      }
      const gy = plat.y;

      const yaw = hashDet(seed + 3) * Math.PI * 2;
      const hHash = hashDet(seed + 4);
      const height = 0.16 + hHash * 0.18;
      const halfW = 0.028 + hashDet(seed + 5) * 0.016;
      const curve = 0.03 + hashDet(seed + 6) * 0.05;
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
      positions[pOff + 1] = gy - 0.015;
      positions[pOff + 2] = cz - rightZ * halfW;

      positions[pOff + 3] = cx + rightX * halfW;
      positions[pOff + 4] = gy - 0.015;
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

  const nodeId = "pbl-meadow-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: PBL_GRASS_VERTEX_GLSL, fragment: PBL_GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: PBL_GRASS_VERTEX_WGSL, fragment: PBL_GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.92, 0.36, 0.48 * motionScale, 0.16] },
          grassTime: { type: "f32", value: 0 },
          sunDir: { type: "vec3", value: [0.55, 0.68, 0.48] },
          sunColor: { type: "color3", value: [1.0, 0.94, 0.80] },
          skyColor: { type: "color3", value: [0.64, 0.82, 0.96] }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    grass,
    update(dt, px, pz, vx, vz, grounded, timeSec, handle) {
      if (grounded) {
        const spd = Math.hypot(vx, vz);
        const dirX = spd > 0.05 ? vx / spd : 0;
        const dirZ = spd > 0.05 ? vz / spd : 0;
        grass.stamp(px, pz, 0.68, dirX, dirZ, spd > 0.15 ? 0.9 : 0.45);
      }
      grass.step(Math.max(0, Math.min(0.1, dt)), [px, pz]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      handle?.setUniform?.("grassTime", timeSec);
      handle?.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
    }
  };
}
