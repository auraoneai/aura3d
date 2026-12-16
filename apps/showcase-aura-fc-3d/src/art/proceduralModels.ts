/**
 * WP-09 — Aura FC 3D (`apps/showcase-aura-fc-3d`)
 * Procedural Multi-Material Stadium, Goal, Broadcast & 6-Venue Architectural Art Library.
 *
 * Replaces all 10 static prop & stadium GLBs and raw primitive placeholders
 * with true curved, multi-material `@aura3d/engine` 5.5.1 assemblies built via
 * `proceduralKernel.ts` (zero `three` imports; WebGPU + WebGL2 dual-backend clean)
 * while preserving all 5 rigged `skins=1` athlete & supporter GLBs.
 */
import {
  AuraNodeBuilder,
  geometry,
  group,
  material,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraSceneNode
} from "@aura3d/engine";

type AuraGroupNode = ReturnType<typeof group> extends AuraNodeBuilder<infer TNode> ? TNode : AuraSceneNode;
import {
  articulatedFolkSlots,
  assembleMultiMaterialNode,
  bakeMeshCavityAO,
  bevelBoxMesh,
  buildGroupedGeometrySpec,
  coniferBoughTierMesh,
  extrudePolygonMesh,
  hash01,
  icosphereFacetMesh,
  icosphereSmoothMesh,
  latheMesh,
  latticeTrussMesh,
  layeredCanopyMesh,
  loftSectionsMesh,
  memoizeGeometry,
  mergeRawMeshes,
  paintMeshColors,
  sculptAnatomicalLimbMesh,
  sculptCurvedHairLockMesh,
  sculptDrapedGarmentMesh,
  sculptHumanoidLimbMesh,
  sculptOrganicSdfMesh,
  sculptStylizedHeadMesh,
  stratifiedCliffMesh,
  subdivideSmoothMesh,
  taubinSmoothMesh,
  transformMesh,
  tubeSweepMesh,
  type MultiMatSlot,
  type RawMesh,
  type V2,
  type V3,
  type V4
} from "../../../showcase-port-shared/proceduralKernel";
import {
  WGSL_CLIP,
  WGSL_ENVIRONMENT_FOG,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";
import {
  BALL_VIS_R,
  GOAL_DEPTH,
  GOAL_H,
  GOAL_HALF_W,
  PITCH_HX,
  PITCH_HZ,
  POST_R
} from "../game/dims";
import { sierraCoastalLagoonShaderSpec } from "../game/shaders";
import type { VenueId } from "../game/types";

const TAU = Math.PI * 2;

export interface MaterialSlot {
  readonly mesh: RawMesh;
  readonly material: AuraMaterialSpec;
}

/* -------------------------------------------------------------------------- */
/* Dual GLSL + WGSL Custom Material Twins (`backend: "auto"` clean)           */
/* -------------------------------------------------------------------------- */

function parseHexLinearRgb(hex: AuraColor): readonly [number, number, number] {
  if (Array.isArray(hex)) return [hex[0] ?? 0.5, hex[1] ?? 0.5, hex[2] ?? 0.5];
  const raw = String(hex).trim().replace(/^#/, "");
  const full = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw.padEnd(6, "0");
  const n = Number.parseInt(full.slice(0, 6), 16);
  const toLin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [toLin(((n >> 16) & 255) / 255), toLin(((n >> 8) & 255) / 255), toLin((n & 255) / 255)];
}

const fmtWgslVec3 = (v: readonly [number, number, number]): string =>
  `vec3<f32>(${v[0].toFixed(5)}, ${v[1].toFixed(5)}, ${v[2].toFixed(5)})`;

const WGSL_VIS_SCENE = /* wgsl */ `
fn a3dSunRadiance() -> vec3<f32> { return aura.u_a3dSunColor * max(aura.u_a3dSunIntensity, 0.0); }
fn a3dHemiLight(n: vec3<f32>) -> vec3<f32> {
  let up = clamp(n.y / max(length(n), 1e-4) * 0.5 + 0.5, 0.0, 1.0);
  return mix(aura.u_a3dHemiGround, aura.u_a3dHemiSky, up);
}
`;

const LIT_VIS_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct VisVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vVisWorld: vec3<f32>,
  @location(1) vVisNormal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>
) -> VisVarying {
  var out: VisVarying;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vVisWorld = world.xyz;
  out.vVisNormal = normalize(a3dMat3Mul(aura.u_modelMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);

/** Wraps `material.strata` with a complete WebGPU WGSL twin for alpine, Corcovado & Andean peaks. */
export function pairedStrataMaterial(options: Parameters<typeof material.strata>[0] = {}): AuraMaterialSpec {
  const base = material.strata(options);
  const colors = (options?.colors ?? ["#6d7888", "#d8e6f4", "#465160", "#eef5fc", "#333c48"]).map(parseHexLinearRgb);
  const hasSlope = options?.slope !== undefined;
  const cases = colors.map((c, idx) => `    case ${idx}: { albedo = ${fmtWgslVec3(c)}; }`).join("\n");
  const slopeBlock = hasSlope
    ? `  let slopeDeg = degrees(acos(clamp(N.y, -1.0, 1.0)));
  let flatMix = 1.0 - smoothstep(aura.u_strataSlope.x - aura.u_strataSlope.y * 0.5, aura.u_strataSlope.x + aura.u_strataSlope.y * 0.5, slopeDeg);
  let flatAlbedo = aura.u_strataFlatColor * (1.0 + grain * aura.u_strataNoise * 0.9);
  albedo = mix(albedo, flatAlbedo, flatMix);`
    : "";
  const fragment = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_VIS_SCENE, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @builtin(front_facing) frontFacing: bool,
  @location(0) vVisWorld: vec3<f32>,
  @location(1) vVisNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let nSign = select(-1.0, 1.0, frontFacing);
  let N = a3dSafeNormalize3(vVisNormal * nSign, vec3<f32>(0.0, 1.0, 0.0));
  let scale = max(aura.u_strataNoiseScale, 0.01);
  let q = vec2<f32>(vVisWorld.x + vVisWorld.z * 0.73, vVisWorld.y * 0.5) / scale + aura.u_strataSeed.xy;
  let warp = (a3dFbm2(q, 4) - 0.5) * 2.0;
  let grain = a3dFbm2(vec2<f32>(vVisWorld.x - vVisWorld.z * 0.41, vVisWorld.y * 3.0) / (scale * 0.18) + aura.u_strataSeed.yz, 3) - 0.5;
  let span = max(aura.u_strataRange.y - aura.u_strataRange.x, 0.001);
  let f = (vVisWorld.y - aura.u_strataRange.x) / span * aura.u_strataBands + warp * aura.u_strataNoise * 0.9;
  let layer = floor(f);
  let within = f - layer;
  let idx = i32(a3dModF(layer, ${colors.length}.0));
  var albedo = ${fmtWgslVec3(colors[0]!)};
  switch (idx) {
${cases}
    default: {}
  }
  let jitter = a3dHash21(vec2<f32>(layer * 7.13, aura.u_strataSeed.x * 3.0)) - 0.5;
  albedo = albedo * (1.0 + jitter * 2.0 * aura.u_strataVariation);
  let seamMask = smoothstep(0.0, 0.07, within) * (1.0 - smoothstep(0.93, 1.0, within));
  albedo = albedo * mix(1.0, 0.55 + 0.45 * seamMask, aura.u_strataSeam);
  albedo = albedo * (1.0 + grain * aura.u_strataNoise * 0.8);
${slopeBlock}
  albedo = max(albedo, vec3<f32>(0.0));
  let sunDir = a3dSafeNormalize3(aura.u_a3dSunDirection, vec3<f32>(0.38, 0.82, 0.42));
  let ndl = max(dot(N, sunDir), 0.0);
  let lit = albedo * (a3dHemiLight(N) * 0.95 + a3dSunRadiance() * ndl * (1.0 - aura.u_strataRoughness * 0.35));
  let fogged = a3dApplyEnvironmentFog(lit, vVisWorld, fragCoord.xy);
  return vec4<f32>(a3dFinite3(fogged), 1.0);
}`);
  return { ...base, custom: { ...base.custom!, wgsl: { vertex: LIT_VIS_VERTEX_WGSL, fragment } } };
}

/* -------------------------------------------------------------------------- */
/* Stadium & Broadcast Physical Material Palette (`>= 10` distinct presets)   */
/* -------------------------------------------------------------------------- */

export const FC_MAT = {
  goalPostWhite: material.clearcoatPaint({
    name: "fifa powder-coat white",
    color: "#f6f8fc",
    roughness: 0.12,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35
  }),
  anodizedSilver: material.studioMetal({
    name: "anodized stadium aluminium",
    color: "#ced8e3",
    metalness: 0.9,
    roughness: 0.22
  }),
  trophySterling: material.studioMetal({
    name: "championship sterling silver",
    color: "#eef3f9",
    metalness: 0.96,
    roughness: 0.12
  }),
  trophyGoldTrim: material.studioMetal({
    name: "championship 24k gold trim",
    color: "#f4c44e",
    metalness: 0.92,
    roughness: 0.18
  }),
  darkSteel: material.brushedMetal({
    name: "galvanized structural steel",
    color: "#222d3b",
    roughness: 0.36
  }),
  stormNavyShell: material.carPaint({
    name: "storm navy dugout shell",
    color: "#18283e",
    roughness: 0.22,
    clearcoat: 0.86,
    clearcoatRoughness: 0.1
  }),
  seatQuiltFabric: material.fabric({
    name: "quilted technical seat upholstery",
    color: "#24364e",
    roughness: 0.84,
    sheen: 0.35,
    sheenColor: "#7ea2cc"
  }),
  tunnelBellowsFabric: material.fabric({
    name: "telescopic tunnel canvas",
    color: "#152338",
    roughness: 0.82,
    sheen: 0.28,
    sheenColor: "#5c7ca6"
  }),
  ballPearl: material.clearcoatPaint({
    name: "thermally bonded match pearl",
    color: "#f9fbff",
    roughness: 0.14,
    clearcoat: 0.94,
    clearcoatRoughness: 0.07
  }),
  ballNavyPanel: material.carPaint({
    name: "match ball star panel",
    color: "#14243b",
    roughness: 0.18,
    clearcoat: 0.88,
    clearcoatRoughness: 0.09
  }),
  ballAccentSeam: material.lacquer({
    name: "match ball speed seam",
    color: "#d8ff3e",
    roughness: 0.18,
    clearcoat: 0.82,
    clearcoatRoughness: 0.1
  }),
  blackRubber: material.blackRubber({
    name: "non-slip vulcanized rubber",
    color: "#171a20",
    roughness: 0.86
  }),
  concreteBase: material.matteClay({
    name: "architectural precast concrete",
    color: "#2a3340",
    roughness: 0.86
  }),
  granitePlinth: material.ceramic({
    name: "honed obsidian granite",
    color: "#181f28",
    roughness: 0.28
  }),
  // WebGPU-safe translucent polycarbonate / ETFE (never studioGlass with opacity < 1)
  polycarbonateRoof: material.physical({
    name: "curved dugout polycarbonate",
    color: "#d6edf8",
    roughness: 0.05,
    opacity: 0.42,
    clearcoat: 1,
    ior: 1.5
  }),
  etfePillow: material.physical({
    name: "inflated etfe stadium cushion",
    color: "#dceefb",
    roughness: 0.06,
    opacity: 0.44,
    clearcoat: 1,
    ior: 1.5
  }),
  nylonCord: material.pbr({
    name: "braided goal tension cord",
    color: "#e2e8f0",
    roughness: 0.72,
    metalness: 0.04
  }),
  supporterKitCloth: material.fabric({
    name: "supporter club jersey micromesh",
    color: "#ffffff",
    roughness: 0.62,
    clearcoat: 0,
    envMapIntensity: 0.09,
    sheen: 0.36,
    sheenRoughness: 0.68,
    sheenColor: "#eef4fc"
  }),
  supporterScarfCloth: material.felt({
    name: "supporter knit wool scarf",
    color: "#ffffff",
    roughness: 0.66,
    clearcoat: 0,
    envMapIntensity: 0.08,
    sheen: 0.38,
    sheenColor: "#f4f7fb"
  }),
  supporterDenim: material.sneakerMesh({
    name: "supporter stadium denim slate",
    color: "#1e2736",
    roughness: 0.66,
    clearcoat: 0,
    envMapIntensity: 0.08,
    sheen: 0.2,
    sheenColor: "#526580"
  }),
  cleatLeather: material.lacquer({
    name: " football cleat kangaroo leather",
    color: "#171a22",
    roughness: 0.36,
    clearcoat: 0.24,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.28
  })
} as const;

/* -------------------------------------------------------------------------- */
/* Ergonomic Multi-Material & Mesh Helpers                                    */
/* -------------------------------------------------------------------------- */

/**
 * Mesh built with typed-array attribute storage. The kernel's `RawMesh` declares `number[]` fields; these typed
 * arrays have always been handed to it as-is at runtime, so `typedToRawMesh` only restates the static type
 * (no copy, identical values and array kinds).
 */
interface TypedRawMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly colors?: Float32Array;
  readonly analyticNormals?: boolean;
}

const typedToRawMesh = (mesh: TypedRawMesh): RawMesh => mesh as unknown as RawMesh;

function combineRaw(meshes: readonly RawMesh[]): RawMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const hasColors = meshes.some((m) => m.colors && m.colors.length > 0);
  const anyAnalytic = meshes.length > 0 && meshes.some((m) => m.analyticNormals === true);
  const colors: number[] | undefined = hasColors ? [] : undefined;
  for (const m of meshes) {
    const vCount = Math.floor(m.positions.length / 3);
    const vOff = positions.length / 3;
    for (let i = 0; i < m.positions.length; i += 1) positions.push(m.positions[i]!);
    for (let i = 0; i < m.normals.length; i += 1) normals.push(m.normals[i]!);
    for (let i = 0; i < m.uvs.length; i += 1) uvs.push(m.uvs[i]!);
    if (colors) {
      if (m.colors && m.colors.length >= vCount * 4) {
        for (let i = 0; i < vCount * 4; i += 1) colors.push(m.colors[i]!);
      } else {
        for (let i = 0; i < vCount; i += 1) colors.push(1, 1, 1, 1);
      }
    }
    for (let i = 0; i < m.indices.length; i += 1) indices.push(m.indices[i]! + vOff);
  }
  return typedToRawMesh({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    ...(colors ? { colors: new Float32Array(colors) } : {}),
    ...(anyAnalytic ? { analyticNormals: true } : {})
  });
}

const place = (src: RawMesh, pos?: V3, rot?: V3, scale?: number | V3): RawMesh =>
  transformMesh(src, { pos, rot, scale });

const box = (wx: number, wy: number, wz: number, bevel = 0.02): RawMesh =>
  bevelBoxMesh(wx, wy, wz, bevel);

function tube(pts: readonly V3[], radii: number | readonly number[], radialSegs = 8, capEnds = true): RawMesh {
  const spine: V4[] = pts.map((p, idx) => [
    p[0],
    p[1],
    p[2],
    typeof radii === "number" ? radii : (radii[Math.min(idx, radii.length - 1)] ?? 0.04)
  ]);
  return tubeSweepMesh(spine, radialSegs, capEnds);
}

const _memoCache = new Map<string, unknown>();
function memo<T>(key: string, compute: () => T): T {
  if (_memoCache.has(key)) return _memoCache.get(key) as T;
  const val = compute();
  _memoCache.set(key, val);
  return val;
}

function assembleSlots(
  name: string,
  slots: readonly MaterialSlot[],
  options: {
    readonly id?: string;
    readonly position?: V3;
    readonly rotation?: V3;
    readonly scale?: number | V3;
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
    readonly visible?: boolean;
    readonly coalesceColors?: boolean;
    readonly geometryCacheKey?: string;
  } = {}
): AuraNodeBuilder<AuraGroupNode> {
  const nonEmpty = slots.filter((s) => s.mesh.positions.length > 0 && s.mesh.indices.length > 0);
  if (nonEmpty.length === 0) {
    let empty = group(name, [], {
      ...(options.position ? { position: options.position } : {}),
      ...(options.rotation ? { rotation: options.rotation } : {}),
      ...(options.scale !== undefined ? { scale: options.scale } : {})
    });
    if (options.id) empty = empty.runtime({ id: options.id });
    return empty;
  }
  const materials: AuraMaterialSpec[] = [];
  const multiSlots: MultiMatSlot[] = nonEmpty.map((s) => {
    let matIdx = materials.indexOf(s.material);
    if (matIdx < 0) {
      matIdx = materials.length;
      materials.push(s.material);
    }
    return { mesh: s.mesh, materialIndex: matIdx };
  });
  if (options.coalesceColors === false && options.geometryCacheKey) {
    const slotSpecs = memo(`${options.geometryCacheKey}:compact-slots`, () => {
      const grouped = new Map<number, RawMesh[]>();
      for (const s of multiSlots) {
        let arr = grouped.get(s.materialIndex);
        if (!arr) {
          arr = [];
          grouped.set(s.materialIndex, arr);
        }
        arr.push(s.mesh);
      }
      return materials.map((_, idx) => mergeRawMeshes(grouped.get(idx) ?? []));
    });
    const children = slotSpecs.map((sp, idx) =>
      geometry.custom(sp, {
        name: `${name}-${idx}`,
        material: materials[idx]!,
        castShadow: options.castShadow ?? true,
        receiveShadow: options.receiveShadow ?? true
      })
    );
    let builder = group(name, children, {
      ...(options.position ? { position: options.position } : {}),
      ...(options.rotation ? { rotation: options.rotation } : {}),
      ...(options.scale !== undefined ? { scale: options.scale } : {})
    });
    if (options.id) builder = builder.runtime({ id: options.id });
    if (options.visible === false) {
      const Ctor = builder.constructor as typeof AuraNodeBuilder<AuraGroupNode>;
      return new Ctor({ ...builder.toJSON(), visible: false } as unknown as AuraGroupNode);
    }
    return builder;
  }
  return assembleMultiMaterialNode(name, multiSlots, materials, options);
}

export function stampNoCastShadow<TNode extends AuraSceneNode>(builder: AuraNodeBuilder<TNode>): AuraNodeBuilder<TNode> {
  return new AuraNodeBuilder<TNode>({ ...builder.toJSON(), castShadow: false } as TNode);
}

function practicalGlow(name: string, hex: string, intensity = 1.1): AuraMaterialSpec {
  return memo(`glow:${hex}:${intensity}`, () =>
    material.emissive({
      name,
      color: hex,
      emissive: hex,
      emissiveIntensity: intensity,
      practical: true
    })
  );
}

function accentCarPaint(name: string, hex: string): AuraMaterialSpec {
  return memo(`accentPaint:${hex}`, () =>
    material.carPaint({
      name,
      color: hex,
      roughness: 0.2,
      clearcoat: 0.88,
      clearcoatRoughness: 0.09
    })
  );
}

/* -------------------------------------------------------------------------- */
/* 1. FIFA Regulation Goalframe + Contoured Net Panels + Match Ball           */
/* -------------------------------------------------------------------------- */

/**
 * Sculpted multi-material FIFA goalframe (`fc-goal-mesh-${sx}`), centered at
 * `[sx * (PITCH_HX + GOAL_DEPTH * 0.5), 0, 0]` with unit scale `[1, 1, 1]` and exact
 * local geometry bounds spanning `[GOAL_DEPTH, GOAL_H, GOAL_HALF_W * 2]` (`2.6 x 2.85 x 7.6 m`).
 */
export function buildFifaGoalFrameNode(sx: -1 | 1, accentHex: string): AuraNodeBuilder<AuraGroupNode> {
  const hx = GOAL_DEPTH * 0.5;
  const postR = POST_R;
  const stanchionR = 0.036;
  const baseR = 0.056;
  const xFront = -sx * (hx - postR);
  const xBack = sx * (hx - baseR);
  const zN = -(GOAL_HALF_W - postR);
  const zS = GOAL_HALF_W - postR;
  const yBar = GOAL_H - postR;

  // Continuous U-portal: left post -> mitered elbow -> crossbar -> mitered elbow -> right post
  const portalPts: V3[] = [
    [xFront, 0, zN],
    [xFront, yBar - 0.14, zN],
    [xFront, yBar - 0.03, zN + 0.04],
    [xFront, yBar, zN + 0.15],
    [xFront, yBar, zS - 0.15],
    [xFront, yBar - 0.03, zS - 0.04],
    [xFront, yBar - 0.14, zS],
    [xFront, 0, zS]
  ];
  const whiteFrame = combineRaw([
    tube(portalPts, postR, 12, true),
    place(box(postR * 2.0, 0.06, postR * 2.0, 0.01), [xFront, 0.03, zN]),
    place(box(postR * 2.0, 0.06, postR * 2.0, 0.01), [xFront, 0.03, zS])
  ]);

  // Anodized recessed net-hook rails along rear of posts & crossbar + ground collars
  const xHook = xFront + sx * (postR * 0.92);
  const netHookHardware = combineRaw([
    place(box(0.028, yBar - 0.18, 0.032, 0.006), [xHook, (yBar - 0.1) * 0.5, zN]),
    place(box(0.028, yBar - 0.18, 0.032, 0.006), [xHook, (yBar - 0.1) * 0.5, zS]),
    place(box(0.028, 0.032, (zS - zN) - 0.24, 0.006), [xHook, yBar - 0.02, 0]),
    place(latheMesh([[0, 0], [postR * 0.98, 0], [postR * 0.95, 0.12], [0, 0.12]], 12), [xFront, 0, zN]),
    place(latheMesh([[0, 0], [postR * 0.98, 0], [postR * 0.95, 0.12], [0, 0.12]], 12), [xFront, 0, zS])
  ]);

  // Curved European D-stanchions + upper support arms + diagonal tension struts
  const stanchions: RawMesh[] = [];
  for (const zSide of [zN, zS]) {
    stanchions.push(
      tube(
        [
          [xFront + sx * 0.05, yBar - 0.06, zSide],
          [xFront + sx * (GOAL_DEPTH * 0.44), yBar - 0.08, zSide],
          [xBack - sx * 0.12, yBar * 0.78, zSide],
          [xBack, 0.08, zSide]
        ],
        stanchionR,
        8,
        true
      ),
      tube(
        [
          [xFront + sx * 0.04, 0.08, zSide],
          [xBack, 0.08, zSide]
        ],
        baseR * 0.72,
        8,
        true
      ),
      tube(
        [
          [xFront + sx * (GOAL_DEPTH * 0.42), yBar - 0.09, zSide],
          [xBack - sx * 0.04, 0.14, zSide]
        ],
        stanchionR * 0.65,
        6,
        true
      )
    );
  }
  // Rear upper tie bar connecting both D-stanchions
  stanchions.push(
    tube(
      [
        [xFront + sx * (GOAL_DEPTH * 0.44), yBar - 0.08, zN],
        [xFront + sx * (GOAL_DEPTH * 0.44), yBar - 0.08, zS]
      ],
      stanchionR * 0.8,
      8,
      true
    )
  );

  // Weighted rubberized rear ground bar + accent corner anchor caps
  const rearGroundBar = combineRaw([
    place(box(baseR * 2, baseR * 1.9, (zS - zN) + postR * 0.6, 0.018), [xBack, baseR * 0.95, 0])
  ]);
  const accentAnchors = combineRaw([
    place(box(baseR * 1.9, 0.12, postR * 2, 0.02), [xBack, 0.07, zN]),
    place(box(baseR * 1.9, 0.12, postR * 2, 0.02), [xBack, 0.07, zS])
  ]);

  // Braided top & rear tension cords
  const tensionCords = combineRaw([
    tube([[xHook, yBar - 0.02, zN * 0.62], [xBack, 0.12, zN * 0.72]], 0.012, 5, true),
    tube([[xHook, yBar - 0.02, zS * 0.62], [xBack, 0.12, zS * 0.72]], 0.012, 5, true)
  ]);

  return assembleSlots(
    `fc-goal-mesh-${sx}`,
    [
      { mesh: whiteFrame, material: FC_MAT.goalPostWhite },
      { mesh: netHookHardware, material: FC_MAT.anodizedSilver },
      { mesh: combineRaw(stanchions), material: FC_MAT.darkSteel },
      { mesh: rearGroundBar, material: FC_MAT.blackRubber },
      { mesh: accentAnchors, material: accentCarPaint("goal anchor accent", accentHex) },
      { mesh: tensionCords, material: FC_MAT.nylonCord }
    ],
    {
      id: `fc-goal-mesh-${sx}`,
      position: [sx * (PITCH_HX + hx), 0, 0],
      scale: [1, 1, 1],
      castShadow: true,
      receiveShadow: true
    }
  );
}

/** Subdivided contoured goal-net panel (`uSegs x vSegs`) with subtle parabolic sag and `[0..1]` UVs. */
function buildSubdividedNetSheet(
  samplePoint: (u: number, v: number) => V3,
  normalHint: V3,
  uSegs = 12,
  vSegs = 8
): AuraCustomGeometrySpec {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let iv = 0; iv <= vSegs; iv += 1) {
    const v = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu += 1) {
      const u = iu / uSegs;
      const p = samplePoint(u, v);
      positions.push(p[0], p[1], p[2]);
      normals.push(normalHint[0], normalHint[1], normalHint[2]);
      uvs.push(u, v);
    }
  }
  const row = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv += 1) {
    for (let iu = 0; iu < uSegs; iu += 1) {
      const a = iv * row + iu;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return mergeRawMeshes([{ positions, normals, uvs, indices }]);
}

/** Contoured rear goal-net curtain (`net-back-${sx}`), centered around `[backX, GOAL_H / 2, 0]`. */
export function buildGoalNetBackGeometry(sx: -1 | 1): AuraCustomGeometrySpec {
  const halfZ = GOAL_HALF_W - 0.04;
  const halfY = (GOAL_H - 0.08) * 0.5;
  return buildSubdividedNetSheet(
    (u, v) => {
      const z = (u * 2 - 1) * halfZ;
      const y = (v * 2 - 1) * halfY;
      // Natural inward/outward catenary drape toward rear base bar
      const drape = -sx * (1 - v) * 0.14 + sx * Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.11;
      return [drape, y, z];
    },
    [sx, 0, 0],
    16,
    10
  );
}

/** Contoured top goal-net canopy (`net-roof-${sx}`), centered around `[gx + sx * GOAL_DEPTH / 2, GOAL_H, 0]`. */
export function buildGoalNetRoofGeometry(sx: -1 | 1): AuraCustomGeometrySpec {
  const halfX = GOAL_DEPTH * 0.46;
  const halfZ = GOAL_HALF_W - 0.05;
  return buildSubdividedNetSheet(
    (u, v) => {
      const x = (u * 2 - 1) * halfX;
      const z = (v * 2 - 1) * halfZ;
      const sag = -Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.09 - (sx > 0 ? u : 1 - u) * 0.05;
      return [x, sag, z];
    },
    [0, 1, 0],
    10,
    14
  );
}

/** Contoured side goal-net cheek panel (`net-n-${sx}` / `net-s-${sx}`). */
export function buildGoalNetSideGeometry(sx: -1 | 1, sideSign: -1 | 1): AuraCustomGeometrySpec {
  const halfX = GOAL_DEPTH * 0.46;
  const halfY = (GOAL_H - 0.08) * 0.5;
  return buildSubdividedNetSheet(
    (u, v) => {
      const x = (u * 2 - 1) * halfX;
      const y = (v * 2 - 1) * halfY;
      const sag = -sideSign * Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.06;
      // Taper slightly at upper-rear D-stanchion curve
      const rearFrac = sx > 0 ? u : 1 - u;
      const yClip = v > 0.72 && rearFrac > 0.68 ? -(v - 0.72) * (rearFrac - 0.68) * 0.55 : 0;
      return [x, y + yClip, sag];
    },
    [0, 0, sideSign],
    10,
    10
  );
}

/**
 * Thermally-bonded championship match ball (`fc-ball-mesh` & `fc-spare-ball`).
 * Sphere is centered at local `[0, BALL_VIS_R, 0]` (`minY = 0`, `maxY = BALL_VIS_R * 2 = 0.42 m`)
 * so `main.ts`'s bottom-pivot rolling transform and `fc-spare-ball` at `y = 0` stay exact.
 */
export function buildMatchBallNode(
  name: string,
  position: V3,
  runtimeId?: string,
  castShadow = true
): AuraNodeBuilder<AuraGroupNode> {
  const r = BALL_VIS_R;
  const [carcass, starPatches, speedSeams] = memo("match-ball-meshes", () => {
    const c = place(icosphereSmoothMesh(r * 0.988, 2, 0, 7), [0, r, 0]);
    const starPoly: V2[] = [];
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * TAU;
      const rad = i % 2 === 0 ? r * 0.36 : r * 0.17;
      starPoly.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    const patchProto = extrudePolygonMesh(starPoly, r * 0.09, r * 0.015, true);
    const d = r * 0.945;
    const sp = combineRaw([
      place(patchProto, [0, r, d], [0, 0, 0]),
      place(patchProto, [0, r, -d], [0, Math.PI, 0]),
      place(patchProto, [d, r, 0], [0, Math.PI * 0.5, 0]),
      place(patchProto, [-d, r, 0], [0, -Math.PI * 0.5, 0]),
      place(patchProto, [0, r + d, 0], [-Math.PI * 0.5, 0, 0]),
      place(patchProto, [0, r - d, 0], [Math.PI * 0.5, 0, 0])
    ]);
    const ringPts = 16;
    const mkLoop = (fn: (a: number) => V3): RawMesh => {
      const pts: V3[] = [];
      for (let i = 0; i <= ringPts; i += 1) pts.push(fn((i / ringPts) * TAU));
      return tube(pts, r * 0.032, 5, false);
    };
    const ss = combineRaw([
      mkLoop((a) => [Math.cos(a) * r * 0.992, r + Math.sin(a) * r * 0.992, 0]),
      mkLoop((a) => [0, r + Math.cos(a) * r * 0.992, Math.sin(a) * r * 0.992]),
      mkLoop((a) => [Math.cos(a) * r * 0.992, r, Math.sin(a) * r * 0.992])
    ]);
    return [c, sp, ss] as const;
  });

  const indexed: MultiMatSlot[] = [
    { mesh: carcass, materialIndex: 0 },
    { mesh: starPatches, materialIndex: 1 },
    { mesh: speedSeams, materialIndex: 2 }
  ];
  return assembleMultiMaterialNode(
    name,
    indexed,
    [FC_MAT.ballPearl, FC_MAT.ballNavyPanel, FC_MAT.ballAccentSeam],
    {
      ...(runtimeId ? { id: runtimeId } : {}),
      position,
      castShadow,
      receiveShadow: true
    }
  );
}

/** Flexible corner-flag mast (`latheMesh` with spring-flex rubber collar & domed finial, height `1.3 m` centered at `0`). */
export function buildCornerPoleGeometry(): AuraCustomGeometrySpec {
  const profile: V2[] = [
    [0, -0.65],
    [0.032, -0.65],
    [0.032, -0.52],
    [0.018, -0.49],
    [0.017, 0.61],
    [0.025, 0.635],
    [0, 0.655]
  ];
  return mergeRawMeshes([latheMesh(profile, 10)]);
}

/** Rippling S-curved corner pennant (`0.28 x 0.19 m`) for `fc-corner-flags`. */
export function buildCornerPennantGeometry(): AuraCustomGeometrySpec {
  const cols = 6;
  const sections: V3[][] = [];
  for (let i = 0; i <= cols; i += 1) {
    const u = i / cols;
    const x = u * 0.28;
    const taper = 1 - u * 0.38;
    const wave = Math.sin(u * Math.PI * 1.65) * 0.026;
    const hy = 0.095 * taper;
    sections.push([
      [x, -hy, wave - 0.006],
      [x, hy, wave - 0.006],
      [x, hy, wave + 0.006],
      [x, -hy, wave + 0.006]
    ]);
  }
  return mergeRawMeshes([loftSectionsMesh(sections, true, true)]);
}

/**
 * Bevelled perimeter LED hoarding cabinet (`[-0.5, 0.5]^3` unit bounds for `fc-hoardings`).
 * Includes overhanging top rain-hood visor, rear kick-strut base, and `[0..1]` `uv.y` mapping
 * required by `hoardingLedShaderSpec`.
 */
export function buildHoardingCabinetGeometry(): AuraCustomGeometrySpec {
  const raw = combineRaw([
    box(1.0, 0.88, 0.72, 0.03),
    place(box(1.0, 0.1, 1.0, 0.018), [0, 0.45, 0]),
    place(box(1.0, 0.1, 0.96, 0.018), [0, -0.45, 0])
  ]);
  const uvs = raw.uvs.slice();
  for (let i = 0; i < raw.positions.length / 3; i += 1) {
    const py = raw.positions[i * 3 + 1]!;
    uvs[i * 2 + 1] = Math.max(0, Math.min(1, py + 0.5));
  }
  return mergeRawMeshes([{ ...raw, uvs }]);
}

/* -------------------------------------------------------------------------- */
/* 2. Towering Lattice Floodlight Masts, Dugouts, Trophy & Broadcast Rigs     */
/* -------------------------------------------------------------------------- */

/**
 * Sculpted 13.4 m stadium floodlight tower (`flood-0..3`):
 * Concrete foundation plinth, open 4-chord `latticeTrussMesh` steel mast, maintenance catwalk,
 * and tilted 18-hood die-cast LED luminaire bank with `practical: true` emitters.
 */
function floodlightTowerUnitMeshes(headY: number): readonly [RawMesh, RawMesh, RawMesh, RawMesh] {
  const mastH = headY - 1.35;
  return memo(`flood-tower:${headY}`, () => {
    const pl = combineRaw([
      place(box(2.1, 0.55, 2.1, 0.06), [0, 0.275, 0]),
      place(box(1.62, 0.65, 1.62, 0.05), [0, 0.82, 0])
    ]);
    const tm = combineRaw([
      place(
        latticeTrussMesh({ span: [1.28, mastH, 1.28], bays: 4, chordRadius: 0.058, braceRadius: 0.032 }),
        [0, 1.1 + mastH * 0.5, 0]
      ),
      tube([[0, 1.1, -0.18], [0, headY - 0.4, -0.18]], 0.065, 6, true),
      place(box(3.8, 0.14, 1.65, 0.025), [0, headY - 0.82, 0.12]),
      tube([[-1.85, headY - 0.12, 0.9], [1.85, headY - 0.12, 0.9], [1.85, headY - 0.12, -0.65], [-1.85, headY - 0.12, -0.65], [-1.85, headY - 0.12, 0.9]], 0.026, 5, false),
      place(
        latticeTrussMesh({ span: [4.2, 2.15, 0.55], bays: 3, chordRadius: 0.042, braceRadius: 0.024 }),
        [0, headY + 0.45, 0.28],
        [0.34, 0, 0]
      )
    ]);
    const hoods: RawMesh[] = [];
    const lenses: RawMesh[] = [];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 6; col += 1) {
        const lx = (col - 2.5) * 0.64;
        const ly = headY - 0.18 + row * 0.64;
        const lz = 0.48 - row * 0.16;
        hoods.push(place(box(0.52, 0.44, 0.34, 0.03), [lx, ly, lz], [0.36, 0, 0]));
        lenses.push(place(box(0.42, 0.32, 0.06, 0.01), [lx, ly - 0.03, lz + 0.16], [0.36, 0, 0]));
      }
    }
    return [pl, tm, combineRaw(hoods), combineRaw(lenses)] as const;
  });
}

export function buildFloodlightTowerNode(
  index: number,
  x: number,
  z: number,
  floodHex: string,
  headY = 12
): AuraNodeBuilder<AuraGroupNode> {
  const yaw = Math.atan2(-x, -z);
  const [plinth, trussMast, hoodMesh, lensMesh] = floodlightTowerUnitMeshes(headY);
  return assembleSlots(
    `flood-${index}`,
    [
      { mesh: plinth, material: FC_MAT.concreteBase },
      { mesh: trussMast, material: FC_MAT.darkSteel },
      { mesh: hoodMesh, material: FC_MAT.anodizedSilver },
      { mesh: lensMesh, material: practicalGlow(`flood-${index}-lamps`, floodHex, 1.45) }
    ],
    {
      position: [x, 0, z],
      rotation: [0, yaw, 0],
      castShadow: false,
      receiveShadow: true
    }
  );
}

/** Batches all 4 stadium corner floodlight towers into one shared multi-material buffer (4 draws vs 16). */
export function buildFloodlightTowersBatchedNode(
  towers: readonly (readonly [number, number])[],
  floodHex: string,
  headY = 12
): AuraNodeBuilder<AuraGroupNode> {
  const [plinth, trussMast, hoodMesh, lensMesh] = floodlightTowerUnitMeshes(headY);
  const plinths: RawMesh[] = [];
  const masts: RawMesh[] = [];
  const hoods: RawMesh[] = [];
  const lenses: RawMesh[] = [];
  for (const [x, z] of towers) {
    const yaw = Math.atan2(-x, -z);
    plinths.push(place(plinth, [x, 0, z], [0, yaw, 0]));
    masts.push(place(trussMast, [x, 0, z], [0, yaw, 0]));
    hoods.push(place(hoodMesh, [x, 0, z], [0, yaw, 0]));
    lenses.push(place(lensMesh, [x, 0, z], [0, yaw, 0]));
  }
  return assembleSlots(
    "fc-flood-towers",
    [
      { mesh: combineRaw(plinths), material: FC_MAT.concreteBase },
      { mesh: combineRaw(masts), material: FC_MAT.darkSteel },
      { mesh: combineRaw(hoods), material: FC_MAT.anodizedSilver },
      { mesh: combineRaw(lenses), material: practicalGlow("fc-flood-lamps", floodHex, 1.45) }
    ],
    { castShadow: false, receiveShadow: true }
  );
}

/**
 * Curved technical-area trainer shelter (`dugout-home`, `dugout-away`):
 * Translucent polycarbonate wraparound canopy (`material.physical`, `castShadow: false`),
 * curved `tubeSweepMesh` C-ribs, rubberized deck, and 6 quilted ergonomic bucket seats.
 */
export function buildTechnicalDugoutNode(
  name: string,
  position: V3,
  rotY: number,
  accentHex: string
): AuraNodeBuilder<AuraGroupNode> {
  const halfW = 2.25;
  const ribArc: readonly V3[] = [
    [0, 0.08, -0.78],
    [0, 0.85, -0.86],
    [0, 1.62, -0.76],
    [0, 2.08, -0.34],
    [0, 2.2, 0.36],
    [0, 2.12, 0.88]
  ];

  // Curved polycarbonate canopy lofted across the width of the shelter
  const canopyRings: V3[][] = [];
  for (let s = 0; s <= 6; s += 1) {
    const x = -halfW + (s / 6) * (halfW * 2);
    const ring: V3[] = [];
    for (const p of ribArc) ring.push([x, p[1], p[2]]);
    for (let k = ribArc.length - 1; k >= 0; k -= 1) {
      const p = ribArc[k]!;
      ring.push([x, p[1] - 0.035, p[2] - 0.035]);
    }
    canopyRings.push(ring);
  }
  const polyCanopy = loftSectionsMesh(canopyRings, true, true);

  // Structural C-ribs + longitudinal purlins
  const ribs: RawMesh[] = [];
  for (const rx of [-halfW, -halfW * 0.34, halfW * 0.34, halfW]) {
    ribs.push(tube(ribArc.map((p) => [rx, p[1], p[2]]), 0.042, 8, true));
  }
  ribs.push(
    tube([[-halfW, 2.12, 0.88], [halfW, 2.12, 0.88]], 0.038, 8, true),
    tube([[-halfW, 1.62, -0.76], [halfW, 1.62, -0.76]], 0.034, 8, true)
  );

  // Non-slip rubber floor deck + brushed aluminium front step sill
  const deckRubber = place(box(halfW * 2 + 0.16, 0.1, 1.78, 0.02), [0, 0.05, 0.04]);
  const sillTrim = place(box(halfW * 2 + 0.2, 0.06, 0.14, 0.015), [0, 0.08, 0.88]);

  // 6 ergonomic bucket seats with side bolsters, quilted cushions & accent headrest trim
  const seatShells: RawMesh[] = [];
  const seatCushions: RawMesh[] = [];
  const seatAccents: RawMesh[] = [];
  for (let i = 0; i < 6; i += 1) {
    const sx = (i - 2.5) * 0.68;
    seatShells.push(
      place(box(0.52, 0.09, 0.48, 0.025), [sx, 0.46, -0.18]),
      place(box(0.5, 0.78, 0.1, 0.03), [sx, 0.86, -0.4], [-0.14, 0, 0]),
      place(tube([[sx, 0.1, -0.22], [sx, 0.44, -0.22]], 0.045, 8, true), [0, 0, 0])
    );
    seatCushions.push(
      place(box(0.42, 0.07, 0.4, 0.02), [sx, 0.51, -0.16]),
      place(box(0.38, 0.52, 0.07, 0.02), [sx, 0.82, -0.35], [-0.14, 0, 0])
    );
    seatAccents.push(place(box(0.28, 0.1, 0.07, 0.018), [sx, 1.18, -0.39], [-0.14, 0, 0]));
  }

  return assembleSlots(
    name,
    [
      { mesh: deckRubber, material: FC_MAT.blackRubber },
      { mesh: sillTrim, material: FC_MAT.anodizedSilver },
      { mesh: combineRaw(ribs), material: FC_MAT.darkSteel },
      { mesh: combineRaw(seatShells), material: FC_MAT.stormNavyShell },
      { mesh: combineRaw(seatCushions), material: FC_MAT.seatQuiltFabric },
      { mesh: combineRaw(seatAccents), material: accentCarPaint(`${name}-accent`, accentHex) },
      { mesh: polyCanopy, material: FC_MAT.polycarbonateRoof }
    ],
    {
      position,
      rotation: [0, rotY, 0],
      castShadow: false,
      receiveShadow: true
    }
  );
}

/** Batches home + away technical dugouts into one grouped multi-material assembly. */
export function buildTechnicalDugoutsBatchedNode(
  placements: readonly { readonly pos: V3; readonly rotY: number }[],
  accentHex: string
): AuraNodeBuilder<AuraGroupNode> {
  const unit = memo("dugout-unit-meshes", () => {
    const halfW = 2.25;
    const ribArc: readonly V3[] = [
      [0, 0.08, -0.78], [0, 0.85, -0.86], [0, 1.62, -0.76],
      [0, 2.08, -0.34], [0, 2.2, 0.36], [0, 2.12, 0.88]
    ];
    const canopyRings: V3[][] = [];
    for (let s = 0; s <= 6; s += 1) {
      const x = -halfW + (s / 6) * (halfW * 2);
      const ring: V3[] = [];
      for (const p of ribArc) ring.push([x, p[1], p[2]]);
      for (let k = ribArc.length - 1; k >= 0; k -= 1) {
        const p = ribArc[k]!;
        ring.push([x, p[1] - 0.035, p[2] - 0.035]);
      }
      canopyRings.push(ring);
    }
    const ribs: RawMesh[] = [];
    for (const rx of [-halfW, -halfW * 0.34, halfW * 0.34, halfW]) {
      ribs.push(tube(ribArc.map((p) => [rx, p[1], p[2]]), 0.042, 8, true));
    }
    ribs.push(
      tube([[-halfW, 2.12, 0.88], [halfW, 2.12, 0.88]], 0.038, 8, true),
      tube([[-halfW, 1.62, -0.76], [halfW, 1.62, -0.76]], 0.034, 8, true)
    );
    const seatShells: RawMesh[] = [];
    const seatCushions: RawMesh[] = [];
    const seatAccents: RawMesh[] = [];
    for (let i = 0; i < 6; i += 1) {
      const sx = (i - 2.5) * 0.68;
      seatShells.push(
        place(box(0.52, 0.09, 0.48, 0.025), [sx, 0.46, -0.18]),
        place(box(0.5, 0.78, 0.1, 0.03), [sx, 0.86, -0.4], [-0.14, 0, 0]),
        tube([[sx, 0.1, -0.22], [sx, 0.44, -0.22]], 0.045, 8, true)
      );
      seatCushions.push(
        place(box(0.42, 0.07, 0.4, 0.02), [sx, 0.51, -0.16]),
        place(box(0.38, 0.52, 0.07, 0.02), [sx, 0.82, -0.35], [-0.14, 0, 0])
      );
      seatAccents.push(place(box(0.28, 0.1, 0.07, 0.018), [sx, 1.18, -0.39], [-0.14, 0, 0]));
    }
    return [
      place(box(halfW * 2 + 0.16, 0.1, 1.78, 0.02), [0, 0.05, 0.04]),
      place(box(halfW * 2 + 0.2, 0.06, 0.14, 0.015), [0, 0.08, 0.88]),
      combineRaw(ribs),
      combineRaw(seatShells),
      combineRaw(seatCushions),
      combineRaw(seatAccents),
      loftSectionsMesh(canopyRings, true, true)
    ] as const;
  });
  const xform = (m: RawMesh) => combineRaw(placements.map(({ pos, rotY }) => place(m, pos, [0, rotY, 0])));
  return assembleSlots(
    "fc-dugouts",
    [
      { mesh: xform(unit[0]), material: FC_MAT.blackRubber },
      { mesh: xform(unit[1]), material: FC_MAT.anodizedSilver },
      { mesh: xform(unit[2]), material: FC_MAT.darkSteel },
      { mesh: xform(unit[3]), material: FC_MAT.stormNavyShell },
      { mesh: xform(unit[4]), material: FC_MAT.seatQuiltFabric },
      { mesh: xform(unit[5]), material: accentCarPaint("dugouts-accent", accentHex) },
      { mesh: xform(unit[6]), material: FC_MAT.polycarbonateRoof }
    ],
    { castShadow: false, receiveShadow: true }
  );
}

/** Wheeled tubular match-ball cage trolley (`fc-ball-cart`) holding 6 spare match balls. */
export function buildBallTrolleyNode(position: V3, accentHex: string): AuraNodeBuilder<AuraGroupNode> {
  const frame: RawMesh[] = [];
  for (const cx of [-0.46, 0.46]) {
    for (const cz of [-0.32, 0.32]) {
      frame.push(tube([[cx, 0.12, cz], [cx, 0.88, cz]], 0.022, 6, true));
    }
  }
  for (const ry of [0.24, 0.54, 0.84]) {
    frame.push(
      tube([[-0.46, ry, -0.32], [0.46, ry, -0.32], [0.46, ry, 0.32], [-0.46, ry, 0.32], [-0.46, ry, -0.32]], 0.018, 6, false)
    );
  }
  // Push handle
  frame.push(tube([[0.46, 0.78, -0.28], [0.62, 0.98, -0.28], [0.62, 0.98, 0.28], [0.46, 0.78, 0.28]], 0.02, 6, true));

  const casters: RawMesh[] = [];
  const wheelProto = latheMesh([[0, -0.02], [0.06, -0.02], [0.06, 0.02], [0, 0.02]], 10);
  for (const cx of [-0.44, 0.44]) {
    for (const cz of [-0.3, 0.3]) {
      casters.push(place(wheelProto, [cx, 0.06, cz], [0, 0, Math.PI * 0.5]));
    }
  }

  const ballsPearl: RawMesh[] = [];
  const ballsTrim: RawMesh[] = [];
  const br = 0.135;
  for (let i = 0; i < 6; i += 1) {
    const bx = ((i % 3) - 1) * 0.27;
    const bz = (i < 3 ? -1 : 1) * 0.14;
    const by = 0.4 + (i % 2) * 0.22;
    ballsPearl.push(place(icosphereFacetMesh(br, 1, 0, 3 + i), [bx, by, bz]));
    ballsTrim.push(place(box(br * 1.3, br * 0.36, br * 1.3, 0.015), [bx, by, bz], [0.4 * i, 0.6 * i, 0]));
  }

  return assembleSlots(
    "fc-ball-cart",
    [
      { mesh: combineRaw(frame), material: accentCarPaint("ball trolley frame", accentHex) },
      { mesh: combineRaw(casters), material: FC_MAT.blackRubber },
      { mesh: combineRaw(ballsPearl), material: FC_MAT.ballPearl },
      { mesh: combineRaw(ballsTrim), material: FC_MAT.ballNavyPanel }
    ],
    { position, castShadow: false, receiveShadow: true }
  );
}

/** Stepped granite-and-brass ceremonial collar around `fc-trophy-plinth` (`y = 0`). */
export function buildTrophyPlinthCollarNode(position: V3, rotY: number): AuraNodeBuilder<AuraGroupNode> {
  const steps = combineRaw([
    place(box(1.68, 0.14, 1.68, 0.03), [0, 0.07, 0]),
    place(box(1.48, 0.16, 1.48, 0.025), [0, 0.2, 0])
  ]);
  const brass = combineRaw([
    place(box(1.52, 0.04, 1.52, 0.01), [0, 0.29, 0]),
    place(box(1.36, 0.05, 1.36, 0.012), [0, 0.88, 0])
  ]);
  return assembleSlots(
    "fc-trophy-plinth-collar",
    [
      { mesh: steps, material: FC_MAT.granitePlinth },
      { mesh: brass, material: FC_MAT.trophyGoldTrim }
    ],
    { position: [position[0], 0, position[2]], rotation: [0, rotY, 0], castShadow: false, receiveShadow: true }
  );
}

/**
 * Monumental 2.2 m European Championship Silver Cup (`fc-trophy-case`), local `minY = 0`
 * so `position[1] === 0.9` sits flush atop `fc-trophy-plinth` (`audit-fixes.test.ts` FC-19).
 */
export function buildChampionshipTrophyNode(position: V3, rotY: number, accentHex: string): AuraNodeBuilder<AuraGroupNode> {
  const basePedestal = latheMesh(
    [
      [0, 0],
      [0.42, 0],
      [0.4, 0.14],
      [0.33, 0.18],
      [0.31, 0.34],
      [0, 0.34]
    ],
    18
  );
  const goldBands = combineRaw([
    latheMesh([[0, 0.34], [0.33, 0.34], [0.33, 0.41], [0, 0.41]], 18),
    latheMesh([[0, 1.72], [0.46, 1.72], [0.48, 1.78], [0, 1.78]], 20),
    latheMesh([[0, 2.04], [0.09, 2.08], [0.07, 2.18], [0, 2.2]], 14)
  ]);
  const silverCup = latheMesh(
    [
      [0, 0.4],
      [0.24, 0.42],
      [0.14, 0.68],
      [0.17, 0.88],
      [0.36, 1.18],
      [0.48, 1.54],
      [0.44, 1.74],
      [0.34, 1.88],
      [0.14, 2.02],
      [0, 2.05]
    ],
    22
  );
  const handles: RawMesh[] = [];
  const ribbons: RawMesh[] = [];
  for (const s of [-1, 1] as const) {
    handles.push(
      tube(
        [
          [s * 0.28, 1.06, 0],
          [s * 0.62, 1.24, 0],
          [s * 0.72, 1.66, 0],
          [s * 0.56, 1.94, 0],
          [s * 0.36, 1.74, 0]
        ],
        [0.036, 0.044, 0.046, 0.04, 0.034],
        10,
        true
      )
    );
    ribbons.push(
      tube(
        [
          [s * 0.64, 1.78, 0.04],
          [s * 0.74, 1.42, 0.12],
          [s * 0.68, 1.04, 0.18]
        ],
        [0.032, 0.038, 0.024],
        6,
        true
      )
    );
  }

  return assembleSlots(
    "fc-trophy-case",
    [
      { mesh: basePedestal, material: FC_MAT.granitePlinth },
      { mesh: silverCup, material: FC_MAT.trophySterling },
      { mesh: goldBands, material: FC_MAT.trophyGoldTrim },
      { mesh: combineRaw(handles), material: FC_MAT.trophySterling },
      { mesh: combineRaw(ribbons), material: accentCarPaint("trophy ribbon", accentHex) }
    ],
    { position, rotation: [0, rotY, 0], castShadow: false, receiveShadow: true }
  );
}

/** Articulated behind-goal TV broadcast camera jib crane (`fc-camera-crane-w` / `fc-camera-crane-e`). */
export function buildBroadcastCraneNode(name: string, position: V3, yaw: number): AuraNodeBuilder<AuraGroupNode> {
  const baseLegs: RawMesh[] = [
    place(latheMesh([[0, 0], [0.44, 0], [0.36, 0.24], [0.22, 1.48], [0, 1.52]], 12), [0, 0, 0])
  ];
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * TAU + Math.PI * 0.25;
    baseLegs.push(
      tube([[0, 0.42, 0], [Math.cos(a) * 1.15, 0.08, Math.sin(a) * 1.15]], 0.055, 7, true),
      place(box(0.26, 0.08, 0.26, 0.02), [Math.cos(a) * 1.18, 0.04, Math.sin(a) * 1.18])
    );
  }
  const jibBoom = combineRaw([
    place(
      latticeTrussMesh({ span: [0.34, 0.34, 5.8], bays: 6, chordRadius: 0.026, braceRadius: 0.015 }),
      [0, 2.35, 1.15],
      [-0.28, 0, 0]
    ),
    // Underslung 3-axis gimbal yoke
    tube([[0, 3.08, 3.72], [0, 2.52, 3.72], [0.22, 2.52, 3.72]], 0.03, 7, true)
  ]);
  const counterweights = combineRaw([
    place(box(0.54, 0.48, 0.42, 0.03), [0, 1.62, -1.48], [-0.28, 0, 0]),
    place(box(0.38, 0.3, 0.48, 0.025), [0, 2.52, 3.82])
  ]);
  const lensHood = combineRaw([
    place(box(0.32, 0.26, 0.2, 0.018), [0, 2.52, 4.12]),
    place(latheMesh([[0, 0], [0.11, 0], [0.13, 0.14], [0, 0.14]], 12), [0, 2.52, 4.02], [Math.PI * 0.5, 0, 0])
  ]);
  const tallyLed = place(box(0.08, 0.05, 0.05, 0.01), [0, 2.71, 3.96]);

  return assembleSlots(
    name,
    [
      { mesh: combineRaw(baseLegs), material: FC_MAT.darkSteel },
      { mesh: jibBoom, material: FC_MAT.anodizedSilver },
      { mesh: counterweights, material: FC_MAT.blackRubber },
      { mesh: lensHood, material: FC_MAT.stormNavyShell },
      { mesh: tallyLed, material: practicalGlow(`${name}-tally`, "#ff3b30", 1.5) }
    ],
    { position, rotation: [0, yaw, 0], castShadow: false, receiveShadow: true }
  );
}

/** Batches west + east behind-goal TV broadcast jib cranes into one multi-material assembly. */
export function buildBroadcastCranesBatchedNode(
  placements: readonly { readonly pos: V3; readonly yaw: number }[]
): AuraNodeBuilder<AuraGroupNode> {
  const unit = memo("crane-unit-meshes", () => {
    const baseLegs: RawMesh[] = [
      place(latheMesh([[0, 0], [0.44, 0], [0.36, 0.24], [0.22, 1.48], [0, 1.52]], 12), [0, 0, 0])
    ];
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * TAU + Math.PI * 0.25;
      baseLegs.push(
        tube([[0, 0.42, 0], [Math.cos(a) * 1.15, 0.08, Math.sin(a) * 1.15]], 0.055, 7, true),
        place(box(0.26, 0.08, 0.26, 0.02), [Math.cos(a) * 1.18, 0.04, Math.sin(a) * 1.18])
      );
    }
    const jibBoom = combineRaw([
      place(latticeTrussMesh({ span: [0.34, 0.34, 5.8], bays: 6, chordRadius: 0.026, braceRadius: 0.015 }), [0, 2.35, 1.15], [-0.28, 0, 0]),
      tube([[0, 3.08, 3.72], [0, 2.52, 3.72], [0.22, 2.52, 3.72]], 0.03, 7, true)
    ]);
    const counterweights = combineRaw([
      place(box(0.54, 0.48, 0.42, 0.03), [0, 1.62, -1.48], [-0.28, 0, 0]),
      place(box(0.38, 0.3, 0.48, 0.025), [0, 2.52, 3.82])
    ]);
    const lensHood = combineRaw([
      place(box(0.32, 0.26, 0.2, 0.018), [0, 2.52, 4.12]),
      place(latheMesh([[0, 0], [0.11, 0], [0.13, 0.14], [0, 0.14]], 12), [0, 2.52, 4.02], [Math.PI * 0.5, 0, 0])
    ]);
    const tallyLed = place(box(0.08, 0.05, 0.05, 0.01), [0, 2.71, 3.96]);
    return [combineRaw(baseLegs), jibBoom, counterweights, lensHood, tallyLed] as const;
  });
  const xform = (m: RawMesh) => combineRaw(placements.map(({ pos, yaw }) => place(m, pos, [0, yaw, 0])));
  return assembleSlots(
    "fc-camera-cranes",
    [
      { mesh: xform(unit[0]), material: FC_MAT.darkSteel },
      { mesh: xform(unit[1]), material: FC_MAT.anodizedSilver },
      { mesh: xform(unit[2]), material: FC_MAT.blackRubber },
      { mesh: xform(unit[3]), material: FC_MAT.stormNavyShell },
      { mesh: xform(unit[4]), material: practicalGlow("cranes-tally", "#ff3b30", 1.5) }
    ],
    { castShadow: false, receiveShadow: true }
  );
}

/** Telescopic arched stadium players' tunnel (`fc-player-tunnel`, `5.1 m` deep x `4.4 m` wide x `2.4 m` high). */
export function buildPlayerTunnelNode(position: V3, accentHex: string): AuraNodeBuilder<AuraGroupNode> {
  const halfD = 2.55;
  const archCount = 6;
  const hoops: RawMesh[] = [];
  const bellowsRings: V3[][] = [];

  for (let i = 0; i <= archCount; i += 1) {
    const z = -halfD + (i / archCount) * (halfD * 2);
    const pleat = i % 2 === 0 ? 1.0 : 0.95;
    const archPts: V3[] = [];
    for (let s = 0; s <= 10; s += 1) {
      const u = s / 10;
      const a = Math.PI * (1 - u);
      const rx = 2.15 * pleat;
      const y = s === 0 || s === 10 ? 0 : 1.15 + Math.sin(a) * 1.22 * pleat;
      const x = Math.cos(a) * rx;
      archPts.push([x, y, z]);
    }
    hoops.push(tube(archPts, 0.048, 8, true));

    const closedRing: V3[] = [...archPts];
    for (let k = archPts.length - 1; k >= 0; k -= 1) {
      const p = archPts[k]!;
      closedRing.push([p[0] * 0.94, Math.max(0, p[1] - 0.07), z]);
    }
    bellowsRings.push(closedRing);
  }
  const bellowsShell = loftSectionsMesh(bellowsRings, true, true);
  const floorRunner = place(box(3.9, 0.06, halfD * 2, 0.015), [0, 0.03, 0]);
  const portalFascia = combineRaw([
    place(box(4.56, 0.28, 0.24, 0.03), [0, 2.34, halfD]),
    place(box(0.24, 2.34, 0.24, 0.025), [-2.16, 1.17, halfD]),
    place(box(0.24, 2.34, 0.24, 0.025), [2.16, 1.17, halfD])
  ]);
  const portalGlow = place(box(3.8, 0.08, 0.06, 0.01), [0, 2.34, halfD + 0.11]);

  return assembleSlots(
    "fc-player-tunnel",
    [
      { mesh: bellowsShell, material: FC_MAT.tunnelBellowsFabric },
      { mesh: combineRaw(hoops), material: FC_MAT.anodizedSilver },
      { mesh: floorRunner, material: FC_MAT.blackRubber },
      { mesh: portalFascia, material: FC_MAT.stormNavyShell },
      { mesh: portalGlow, material: practicalGlow("tunnel portal led", accentHex, 1.25) }
    ],
    { position, castShadow: false, receiveShadow: true }
  );
}

/**
 * Twin-leg `latticeTrussMesh` scoreboard portal gantry (`fc-gantry`) positioned at `[0, 5.4, -(PITCH_HZ + 9.5)]`.
 * Frames `fc-scoreboard-screen` (`9.5 x 3.1 m` at `[0, 7.2, -(PITCH_HZ + 9.2)]`) cleanly from behind.
 */
export function buildScoreboardGantryNode(position: V3, accentHex: string): AuraNodeBuilder<AuraGroupNode> {
  const [footings, trussSteel, bezelTrim, headerAccent] = memo("gantry-meshes", () => {
    const ts = combineRaw([
      place(latticeTrussMesh({ span: [0.85, 9.4, 0.85], bays: 4, chordRadius: 0.048, braceRadius: 0.028 }), [-5.35, -0.7, -0.35]),
      place(latticeTrussMesh({ span: [0.85, 9.4, 0.85], bays: 4, chordRadius: 0.048, braceRadius: 0.028 }), [5.35, -0.7, -0.35]),
      place(latticeTrussMesh({ span: [11.6, 0.82, 0.9], bays: 5, chordRadius: 0.046, braceRadius: 0.026 }), [0, 3.85, -0.25]),
      place(latticeTrussMesh({ span: [10.4, 0.55, 0.72], bays: 4, chordRadius: 0.038, braceRadius: 0.022 }), [0, -0.05, -0.35])
    ]);
    const ft = combineRaw([
      place(box(1.45, 0.65, 1.45, 0.05), [-5.35, -5.075, -0.35]),
      place(box(1.45, 0.65, 1.45, 0.05), [5.35, -5.075, -0.35])
    ]);
    const bz = combineRaw([
      place(box(10.05, 0.22, 0.44, 0.03), [0, 3.42, 0.25]),
      place(box(10.05, 0.22, 0.44, 0.03), [0, 0.18, 0.25]),
      place(box(0.24, 3.46, 0.44, 0.03), [-4.9, 1.8, 0.25]),
      place(box(0.24, 3.46, 0.44, 0.03), [4.9, 1.8, 0.25])
    ]);
    const ha = place(box(6.4, 0.12, 0.08, 0.015), [0, 3.44, 0.48]);
    return [ft, ts, bz, ha] as const;
  });

  return assembleSlots(
    "fc-gantry",
    [
      { mesh: footings, material: FC_MAT.concreteBase },
      { mesh: trussSteel, material: FC_MAT.darkSteel },
      { mesh: bezelTrim, material: FC_MAT.anodizedSilver },
      { mesh: headerAccent, material: practicalGlow("gantry crest strip", accentHex, 1.2) }
    ],
    { position, castShadow: false, receiveShadow: true }
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Stadium Bowl, Instanced Supporter & Glacier Arch Dome Assemblies        */
/* -------------------------------------------------------------------------- */

/** Stepped 3-riser concrete terrace geometry in `[-0.5, 0.5]^3` unit bounds for `fc-stands`. */
export function buildStandTierGeometry(): AuraCustomGeometrySpec {
  return memo("stand-tier-geom", () => {
    const poly: V2[] = [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, -0.14],
      [0.18, -0.14],
      [0.18, 0.18],
      [-0.16, 0.18],
      [-0.16, 0.5],
      [-0.5, 0.5]
    ];
    const stepped = extrudePolygonMesh(poly, 1.0, 0.018, true);
    return mergeRawMeshes([place(stepped, [0, 0, 0], [0, Math.PI * 0.5, 0])]);
  });
}

/** Flanged structural steel I-beam / box-truss member in `[-0.5, 0.5]^3` unit bounds for `fc-roof-trusses`. */
export function buildRoofTrussGeometry(): AuraCustomGeometrySpec {
  return memo("roof-truss-geom", () =>
    mergeRawMeshes([
      box(1.0, 0.16, 1.0, 0.015),
      place(box(1.0, 0.16, 1.0, 0.015), [0, 0.42, 0]),
      place(box(1.0, 0.16, 1.0, 0.015), [0, -0.42, 0]),
      box(0.28, 0.96, 0.28, 0.015)
    ])
  );
}

/**
 * Multi-material upper stadium bowl, grounded steel support columns & cantilevered VIP canopy (`fc-stadium-bowl`),
 * spanning all 4 far-deck bays with integrated roof trusses in one grouped multi-material assembly.
 */
export function buildStadiumBowlUpperNode(standCount: number, accentHex: string): AuraNodeBuilder<AuraGroupNode> {
  const s = 10.5;
  const topTier = Math.max(0, standCount - 1);
  const zCenter = standCount > 0 ? -(PITCH_HZ + 4.6 + topTier * 2.2 + 1 + 0.272 * s) : -(PITCH_HZ + 6 + 0.272 * s);
  const baseY = (standCount > 0 ? 0.9 + topTier * 1.3 - 1.2 : -0.5) + 0.42 * s;
  const deckY = Math.max(2.6, baseY);
  const wBay = 1.9 * s;
  const totalW = wBay * 4;

  const [rakerMesh, roofDeck, vipGlazing, vipWarmStrip, fasciaRibbon] = memo(`stadium-bowl-meshes:${standCount}`, () => {
    const rakerConcrete: RawMesh[] = [
      place(box(totalW, 1.35, 5.2, 0.08), [0, -1.65, -0.4]),
      place(box(totalW, 1.15, 3.8, 0.07), [0, -0.45, -1.0]),
      place(box(totalW, 1.15, 2.4, 0.07), [0, 0.65, -1.65])
    ];
    const vg = place(box(totalW - 1.6, 1.25, 0.22, 0.02), [0, 1.85, -1.25]);
    const vw = place(box(totalW - 2.4, 0.14, 0.35, 0.015), [0, 2.38, -1.45]);
    // Integrate vertical I-beam support columns + concourse fascia beams grounding `y = 0` directly into darkSteel!
    const steelParts: RawMesh[] = [
      place(box(totalW + 1.8, 0.36, 8.6, 0.05), [0, 3.35, 1.35], [0.09, 0, 0]),
      ...[-1.5, -0.5, 0.5, 1.5, 2.0, -2.0].map((k) =>
        place(latticeTrussMesh({ span: [0.48, 0.62, 8.4], bays: 4, chordRadius: 0.04, braceRadius: 0.024 }), [k * wBay * 0.96, 2.95, 1.25], [0.09, 0, 0])
      ),
      ...[-2, -1, 0, 1, 2].flatMap((idx) => [
        place(box(0.55, deckY * 1.04, 0.55, 0.03), [idx * wBay, deckY * 0.52 - baseY, -1.6]),
        place(box(0.42, deckY * 0.88, 0.42, 0.025), [idx * wBay, deckY * 0.44 - baseY, 1.4])
      ]),
      place(box(totalW + 1.2, 0.65, 0.7, 0.04), [0, Math.max(1.1, deckY - 2.3) - baseY, 1.5]),
      place(box(totalW + 2.0, 0.42, 3.6, 0.04), [0, deckY + 2.85 - baseY, -0.3]),
      place(box(totalW + 1.2, deckY, 0.35, 0.03), [0, Math.max(0.7, deckY * 0.5) - baseY, -2.0])
    ];
    const fr = place(box(totalW + 1.8, 0.22, 0.18, 0.02), [0, 3.74, 5.58]);
    return [combineRaw(rakerConcrete), combineRaw(steelParts), vg, vw, fr] as const;
  });

  return assembleSlots(
    "fc-stadium-bowl",
    [
      { mesh: rakerMesh, material: FC_MAT.concreteBase },
      { mesh: roofDeck, material: FC_MAT.darkSteel },
      { mesh: vipGlazing, material: FC_MAT.polycarbonateRoof },
      { mesh: vipWarmStrip, material: practicalGlow("vip lounge warm", "#ffd996", 0.95) },
      { mesh: fasciaRibbon, material: accentCarPaint("bowl roof fascia", accentHex) }
    ],
    {
      id: "fc-stadium-bowl",
      position: [0, baseY, zCenter],
      castShadow: false,
      receiveShadow: true
    }
  );
}

/**
 * Connected 5-slot articulated stadium supporter geometries (`y = 0..1.68 m`) built via `articulatedFolkSlots`
 * and `mergeRawMeshes` — zero detached floating head/shoulder orbs, 1 instanced draw call per material slot!
 */
export interface SupporterCrowdSlotGeometries {
  readonly coat: AuraCustomGeometrySpec;
  readonly scarfTrim: AuraCustomGeometrySpec;
  readonly skin: AuraCustomGeometrySpec;
  readonly hairHat: AuraCustomGeometrySpec;
  readonly lower: AuraCustomGeometrySpec;
}

export function buildSupporterCrowdSlotGeometries(): SupporterCrowdSlotGeometries {
  return memo("supporter-folk-slots", () => {
    const baseSlots = articulatedFolkSlots({
      height: 1.68,
      coatMat: 0,
      trimMat: 1,
      skinMat: 2,
      hairHatMat: 3,
      trouserMat: 4,
      shoeMat: 4,
      wearingHat: false,
      seed: 19
    });
    // Upgrade stand supporter silhouette with sculpted stylized head, cheering forearm gesture, draped scarf & peaked cap
    const sculptedHead = place(
      taubinSmoothMesh(
        sculptStylizedHeadMesh(0.092, {
          jawTaper: 0.24,
          cheekFullness: 0.10,
          noseBridge: 0.20,
          browRidge: 0.10,
          subdivisions: 2,
          seed: 19
        }),
        2
      ),
      [0, 1.50, 0.012]
    );
    const cheerArmR = sculptAnatomicalLimbMesh(
      [
        { pos: [0.19, 1.28, 0.01], rx: 0.052, rz: 0.054 },
        { pos: [0.25, 1.42, 0.06], rx: 0.048, rz: 0.050, zOffset: 0.004 },
        { pos: [0.23, 1.58, 0.11], rx: 0.040, rz: 0.042 }
      ],
      { ringPoints: 10, capEnds: true }
    );
    const cheerHandR = place(
      subdivideSmoothMesh(bevelBoxMesh(0.046, 0.058, 0.032, 0.010), 1, 0.45),
      [0.225, 1.62, 0.12]
    );
    const scarfTailL = subdivideSmoothMesh(
      loftSectionsMesh(
        [
          [[-0.10, 1.33, 0.11], [-0.03, 1.33, 0.12], [-0.03, 1.35, 0.10], [-0.10, 1.35, 0.09]],
          [[-0.12, 1.16, 0.13], [-0.04, 1.16, 0.14], [-0.04, 1.18, 0.12], [-0.12, 1.18, 0.11]],
          [[-0.13, 0.99, 0.12], [-0.05, 0.99, 0.13], [-0.05, 1.01, 0.11], [-0.13, 1.01, 0.10]]
        ],
        true,
        true
      ),
      1,
      0.42
    );
    const supporterCap = combineRaw([
      subdivideSmoothMesh(
        loftSectionsMesh(
          [
            ovalRing(0, 1.545, 0.006, 0.098, 0.106, 12),
            ovalRing(0, 1.595, 0.002, 0.092, 0.098, 12),
            ovalRing(0, 1.632, -0.004, 0.046, 0.050, 12)
          ],
          true,
          true
        ),
        1,
        0.48
      ),
      subdivideSmoothMesh(
        loftSectionsMesh(
          [
            [[-0.078, 1.548, 0.088], [0, 1.560, 0.098], [0.078, 1.548, 0.088], [0, 1.554, 0.086]],
            [[-0.068, 1.536, 0.168], [0, 1.548, 0.182], [0.068, 1.536, 0.168], [0, 1.542, 0.174]]
          ],
          true,
          true
        ),
        1,
        0.45
      )
    ]);
    const extraByIdx: Record<number, RawMesh[]> = {
      0: [cheerArmR],
      1: [scarfTailL],
      2: [sculptedHead, cheerHandR],
      3: [supporterCap],
      4: []
    };
    const bySlot = (idx: number): AuraCustomGeometrySpec => {
      const meshes = [
        ...baseSlots.filter((s) => s.materialIndex === idx).map((s) => s.mesh),
        ...(extraByIdx[idx] ?? [])
      ];
      return mergeRawMeshes([bakeMeshCavityAO(combineRaw(meshes), 0.24)]);
    };
    return {
      coat: bySlot(0),
      scarfTrim: bySlot(1),
      skin: bySlot(2),
      hairHat: bySlot(3),
      lower: bySlot(4)
    };
  });
}

/** Sculpted supporter jersey/coat + sleeves (`articulatedFolkSlots` slot 0) for `fc-crowd`. */
export function buildSupporterTorsoGeometry(): AuraCustomGeometrySpec {
  return buildSupporterCrowdSlotGeometries().coat;
}

/** Connected supporter neck + head + hands (`articulatedFolkSlots` slot 2) for `fc-crowd-heads`. */
export function buildSupporterHeadGeometry(): AuraCustomGeometrySpec {
  return buildSupporterCrowdSlotGeometries().skin;
}

/** Connected supporter club collar scarf + belt trim (`articulatedFolkSlots` slot 1) for `fc-crowd-scarves`. */
export function buildSupporterScarfGeometry(): AuraCustomGeometrySpec {
  return buildSupporterCrowdSlotGeometries().scarfTrim;
}

/**
 * Cheering front-row articulated supporter (`y = 0..1.86 m`) for `fc-wavers`:
 * Built from `articulatedFolkSlots` + `sculptStylizedHeadMesh` + seamlessly shoulder-sculpted raised arms holding an arched club scarf aloft.
 */
export function buildWaverSupporterGeometry(): AuraCustomGeometrySpec {
  return memo("waver-supporter-geom", () => {
    const baseParts = articulatedFolkSlots({
      height: 1.7,
      coatMat: 0,
      trimMat: 0,
      skinMat: 0,
      hairHatMat: 0,
      trouserMat: 0,
      shoeMat: 0,
      wearingHat: false,
      seed: 31
    }).map((s) => s.mesh);
    const head = place(
      taubinSmoothMesh(
        sculptStylizedHeadMesh(0.094, {
          jawTaper: 0.24,
          cheekFullness: 0.10,
          noseBridge: 0.21,
          browRidge: 0.11,
          subdivisions: 2,
          seed: 31
        }),
        2
      ),
      [0, 1.52, 0.012]
    );
    const armL = sculptAnatomicalLimbMesh(
      [
        { pos: [-0.19, 1.26, 0.01], rx: 0.056, rz: 0.058 },
        { pos: [-0.28, 1.50, 0.06], rx: 0.050, rz: 0.052, zOffset: 0.004 },
        { pos: [-0.26, 1.75, 0.10], rx: 0.040, rz: 0.042 }
      ],
      { ringPoints: 10, capEnds: true }
    );
    const armR = sculptAnatomicalLimbMesh(
      [
        { pos: [0.19, 1.26, 0.01], rx: 0.056, rz: 0.058 },
        { pos: [0.28, 1.50, 0.06], rx: 0.050, rz: 0.052, zOffset: 0.004 },
        { pos: [0.26, 1.75, 0.10], rx: 0.040, rz: 0.042 }
      ],
      { ringPoints: 10, capEnds: true }
    );
    const scarfSections: V3[][] = [];
    for (let i = 0; i <= 8; i += 1) {
      const u = i / 8;
      const sx = (u - 0.5) * 0.62;
      const sy = 1.75 + Math.sin(u * Math.PI) * 0.11;
      const sz = 0.09 + Math.sin(u * Math.PI * 2) * 0.018;
      scarfSections.push([
        [sx, sy - 0.052, sz],
        [sx, sy + 0.052, sz],
        [sx, sy + 0.052, sz + 0.036],
        [sx, sy - 0.052, sz + 0.036]
      ]);
    }
    const raw = combineRaw([
      ...baseParts,
      head,
      armL,
      armR,
      subdivideSmoothMesh(loftSectionsMesh(scarfSections, true, true), 1, 0.42)
    ]);
    return mergeRawMeshes([bakeMeshCavityAO(raw, 0.24)]);
  });
}

/** Nordic glulam-and-steel arch arena roof (`fc-dome`), parked hidden until `applyVenue` activates it. */
export function buildGlacierArchDomeNode(hiddenScale = 0.0001): AuraNodeBuilder<AuraGroupNode> {
  const spanX = 44;
  const spanZ = 34;
  const apexY = 26;
  const timberArches: RawMesh[] = [];
  const steelPurlins: RawMesh[] = [];
  const skylightBays: RawMesh[] = [];

  const zBays = [-24, -12, 0, 12, 24];
  for (const bz of zBays) {
    const pts: V3[] = [];
    for (let s = 0; s <= 14; s += 1) {
      const a = (s / 14) * Math.PI;
      pts.push([-Math.cos(a) * spanX, Math.sin(a) * apexY, bz]);
    }
    timberArches.push(tube(pts, 0.42, 8, true));
  }
  for (const angFrac of [0.22, 0.38, 0.5, 0.62, 0.78]) {
    const a = angFrac * Math.PI;
    const px = -Math.cos(a) * spanX;
    const py = Math.sin(a) * apexY;
    steelPurlins.push(tube([[px, py, -spanZ], [px, py, spanZ]], 0.22, 6, true));
  }
  skylightBays.push(place(box(26, 0.18, 46, 0.04), [0, apexY - 0.65, 0]));

  return assembleSlots(
    "fc-dome",
    [
      { mesh: combineRaw(timberArches), material: material.matteClay({ name: "nordic glulam timber", color: "#8c5d38", roughness: 0.72 }) },
      { mesh: combineRaw(steelPurlins), material: FC_MAT.darkSteel },
      { mesh: combineRaw(skylightBays), material: FC_MAT.polycarbonateRoof }
    ],
    {
      id: "fc-dome",
      position: [0, -90, 0],
      scale: [hiddenScale, hiddenScale, hiddenScale],
      castShadow: false,
      receiveShadow: false
    }
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Bespoke Multi-Material Architectural Backdrops for All 6 Venues         */
/* -------------------------------------------------------------------------- */

/** Helper: curved inflated ETFE pillow panel (`loftSectionsMesh` domed diamond/cushion). */
function buildEtfePillowMesh(width: number, height: number, bulge = 0.75): RawMesh {
  const sections: V3[][] = [];
  for (let i = 0; i <= 4; i += 1) {
    const v = i / 4;
    const y = (v - 0.5) * height;
    const vSin = Math.sin(v * Math.PI);
    const wScale = 0.86 + vSin * 0.14;
    const zB = vSin * bulge;
    const hw = width * 0.5 * wScale;
    sections.push([
      [-hw, y, 0],
      [0, y, zB],
      [hw, y, 0],
      [0, y, -zB * 0.35]
    ]);
  }
  return loftSectionsMesh(sections, true, true);
}

/** Munich: Inflated ETFE cushion stadium bowl shell, diagrid steel ribs & illuminated roof ring. */
function buildMunichBackdropNodes(accentHex: string): AuraNodeBuilder<AuraSceneNode>[] {
  const pillows: RawMesh[] = [];
  const diagrid: RawMesh[] = [];
  const innerGlow: RawMesh[] = [];

  // Curved outer bowl arc behind far stand & stadium corners
  const bays = 11;
  for (let i = 0; i < bays; i += 1) {
    const u = i / (bays - 1) - 0.5;
    const bx = u * 82;
    const curveZ = -(PITCH_HZ + 18.5) + u * u * 11;
    const yaw = -u * 0.42;
    for (let tier = 0; tier < 2; tier += 1) {
      const py = 5.4 + tier * 5.2;
      pillows.push(place(buildEtfePillowMesh(7.1, 4.6, 0.85), [bx, py, curveZ - tier * 0.6], [-0.14, yaw, 0]));
      innerGlow.push(place(box(4.8, 0.24, 0.14, 0.02), [bx, py, curveZ - 0.55 - tier * 0.6], [0, yaw, 0]));
    }
    diagrid.push(
      tube([[bx - 3.6, 2.4, curveZ + 0.4], [bx + 3.6, 13.4, curveZ - 1.1]], 0.09, 6, true),
      tube([[bx + 3.6, 2.4, curveZ + 0.4], [bx - 3.6, 13.4, curveZ - 1.1]], 0.09, 6, true)
    );
  }
  // Illuminated upper ETFE roof ring & cantilevered drip beam
  const roofRingPts: V3[] = [];
  for (let i = 0; i <= 14; i += 1) {
    const u = i / 14 - 0.5;
    roofRingPts.push([u * 88, 14.2, -(PITCH_HZ + 15.2) + u * u * 10]);
  }
  diagrid.push(tube(roofRingPts, 0.28, 8, true));
  innerGlow.push(tube(roofRingPts.map((p) => [p[0], p[1] - 0.34, p[2] + 0.32]), 0.11, 6, true));

  return [
    assembleSlots(
      "fc-venue-munich-etfe-bowl",
      [
        { mesh: combineRaw(diagrid), material: FC_MAT.anodizedSilver },
        { mesh: combineRaw(innerGlow), material: practicalGlow("munich etfe ring", "#6ad4ff", 1.15) },
        { mesh: combineRaw(pillows), material: FC_MAT.etfePillow }
      ],
      { castShadow: false, receiveShadow: true }
    ),
    // Accent corner pylons flanking the stadium bowl
    assembleSlots(
      "fc-venue-munich-pylons",
      [
        {
          mesh: combineRaw([
            place(latticeTrussMesh({ span: [1.6, 15.5, 1.6], bays: 8, chordRadius: 0.07, braceRadius: 0.04 }), [-44, 7.75, -(PITCH_HZ + 13.5)]),
            place(latticeTrussMesh({ span: [1.6, 15.5, 1.6], bays: 8, chordRadius: 0.07, braceRadius: 0.04 }), [44, 7.75, -(PITCH_HZ + 13.5)])
          ]),
          material: FC_MAT.darkSteel
        },
        {
          mesh: combineRaw([
            place(box(1.8, 0.4, 1.8, 0.04), [-44, 15.6, -(PITCH_HZ + 13.5)]),
            place(box(1.8, 0.4, 1.8, 0.04), [44, 15.6, -(PITCH_HZ + 13.5)])
          ]),
          material: practicalGlow("munich crest beacon", accentHex, 1.2)
        }
      ],
      { castShadow: false, receiveShadow: false }
    )
  ];
}

/** Glacier: Nordic timber-and-steel ski-jump inrun arena, jagged stratified alpine peaks & snow spruces. */
function buildGlacierBackdropNodes(accentHex: string): AuraNodeBuilder<AuraSceneNode>[] {
  // Sweeping Nordic ski-jump inrun ramp + start house on the northwest ridge
  const rampSections: V3[][] = [];
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10;
    const rx = -34 + t * 24;
    const ry = 23.5 * Math.pow(1 - t, 1.65) + 3.2;
    const rz = -(PITCH_HZ + 24) + t * 4.5;
    rampSections.push([
      [rx, ry, rz - 1.9],
      [rx, ry + 0.45, rz - 2.05],
      [rx, ry + 0.18, rz],
      [rx, ry + 0.45, rz + 2.05],
      [rx, ry, rz + 1.9],
      [rx, ry - 0.55, rz]
    ]);
  }
  const skiRampSnow = loftSectionsMesh(rampSections, true, true);
  const skiTowerSteel = combineRaw([
    place(latticeTrussMesh({ span: [3.2, 24.5, 3.2], bays: 9, chordRadius: 0.09, braceRadius: 0.05 }), [-34.5, 12.25, -(PITCH_HZ + 24)]),
    place(latticeTrussMesh({ span: [2.2, 12.5, 2.2], bays: 5, chordRadius: 0.07, braceRadius: 0.04 }), [-22, 6.25, -(PITCH_HZ + 21.8)])
  ]);
  const skiTimber = combineRaw([
    place(box(5.4, 3.2, 4.8, 0.08), [-34.5, 25.2, -(PITCH_HZ + 24)]),
    tube([[-34, 22.8, -(PITCH_HZ + 24)], [-22, 11.4, -(PITCH_HZ + 21.8)], [-10, 3.2, -(PITCH_HZ + 19.5)]], 0.34, 8, true)
  ]);
  const skiBeacon = place(box(4.6, 0.45, 0.16, 0.02), [-34.5, 25.4, -(PITCH_HZ + 21.5)]);

  // Jagged alpine peaks across the polar horizon
  const alpineCliffs = combineRaw([
    place(stratifiedCliffMesh({ radiusX: 18, radiusZ: 12, height: 29, terraces: 6, seed: 31 }), [-42, -0.5, -(PITCH_HZ + 38)]),
    place(stratifiedCliffMesh({ radiusX: 22, radiusZ: 14, height: 34, terraces: 7, seed: 47 }), [6, -0.5, -(PITCH_HZ + 42)]),
    place(stratifiedCliffMesh({ radiusX: 19, radiusZ: 13, height: 27, terraces: 6, seed: 63 }), [44, -0.5, -(PITCH_HZ + 37)])
  ]);
  const alpineStrataMat = pairedStrataMaterial({
    colors: ["#2d3a4b", "#516278", "#dce9f7", "#3a495e", "#eef6ff"],
    heightRange: [0, 34],
    bands: 11,
    roughness: 0.76,
    slope: { flatColor: "#eef6ff", angle: 42, blend: 16 }
  });

  // Snow-laden Nordic spruces flanking the arena apron
  const trunks: RawMesh[] = [];
  const boughs: RawMesh[] = [];
  for (const [tx, tz, th, sd] of [
    [-46, -(PITCH_HZ + 16), 8.2, 11],
    [-39, -(PITCH_HZ + 17.5), 7.4, 19],
    [32, -(PITCH_HZ + 19), 8.6, 23],
    [41, -(PITCH_HZ + 16.5), 7.8, 29],
    [48, -(PITCH_HZ + 18.5), 9.1, 37]
  ] as const) {
    trunks.push(tube([[tx, 0, tz], [tx, th * 0.35, tz]], 0.24, 7, true));
    boughs.push(place(coniferBoughTierMesh({ baseRadius: 2.1, height: th, tiers: 5, seed: sd }), [tx, th * 0.16, tz]));
  }

  return [
    geometry.custom(mergeRawMeshes([alpineCliffs]), {
      name: "fc-venue-glacier-peaks",
      material: alpineStrataMat,
      castShadow: false,
      receiveShadow: false
    }),
    assembleSlots(
      "fc-venue-glacier-skijump",
      [
        { mesh: skiTowerSteel, material: FC_MAT.darkSteel },
        { mesh: skiTimber, material: material.matteClay({ name: "glacier larch timber", color: "#8b5a34", roughness: 0.74 }) },
        { mesh: skiRampSnow, material: FC_MAT.goalPostWhite },
        { mesh: skiBeacon, material: practicalGlow("glacier start house glow", accentHex, 1.25) }
      ],
      { castShadow: false, receiveShadow: true }
    ),
    assembleSlots(
      "fc-venue-glacier-spruces",
      [
        { mesh: combineRaw(trunks), material: material.matteClay({ name: "spruce bark", color: "#4a3322", roughness: 0.9 }) },
        { mesh: combineRaw(boughs), material: material.matteClay({ name: "frosted spruce needles", color: "#2c4c48", roughness: 0.82 }) }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Helper: upturned Japanese kawara-tile curved roof eave (`loftSectionsMesh`). */
function buildCurvedKawaraRoofMesh(width: number, depth: number, rise: number): RawMesh {
  const sections: V3[][] = [];
  for (let i = 0; i <= 6; i += 1) {
    const u = i / 6 - 0.5;
    const x = u * width;
    const flare = Math.pow(Math.abs(u) * 2, 2.2) * 0.65;
    const hd = depth * 0.5 + flare * 0.45;
    sections.push([
      [x, flare, -hd],
      [x, rise + flare * 0.35, 0],
      [x, flare, hd],
      [x, flare - 0.16, hd * 0.94],
      [x, rise * 0.72, 0],
      [x, flare - 0.16, -hd * 0.94]
    ]);
  }
  return loftSectionsMesh(sections, true, true);
}

/** Kyoto: Multi-tier curved kawara-tile pavilion stands, 5-tier pagoda, lanterns & sakura/maple trees. */
function buildKyotoBackdropNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const kawaraRoofs: RawMesh[] = [];
  const vermilionTimber: RawMesh[] = [];
  const goldFinials: RawMesh[] = [];
  const lanterns: RawMesh[] = [];

  // 3 sweeping curved kawara pavilion roofs behind the far stand + 5-tier pagoda on the east ridge
  for (const [px, pz, pw] of [[-24, -(PITCH_HZ + 15.5), 22], [0, -(PITCH_HZ + 17.5), 24], [24, -(PITCH_HZ + 15.5), 22]] as const) {
    kawaraRoofs.push(
      place(buildCurvedKawaraRoofMesh(pw, 6.2, 2.1), [px, 7.2, pz]),
      place(buildCurvedKawaraRoofMesh(pw * 0.84, 5.0, 1.8), [px, 10.6, pz - 0.6])
    );
    goldFinials.push(place(box(pw * 0.8, 0.18, 0.22, 0.03), [px, 12.55, pz - 0.6]));
    for (const cx of [-pw * 0.38, -pw * 0.14, pw * 0.14, pw * 0.38]) {
      vermilionTimber.push(tube([[px + cx, 0, pz + 1.4], [px + cx, 10.5, pz + 1.1]], 0.2, 8, true));
    }
    lanterns.push(
      place(latheMesh([[0, 0], [0.24, 0.08], [0.32, 0.42], [0.24, 0.76], [0, 0.84]], 10), [px - pw * 0.26, 6.15, pz + 2.5]),
      place(latheMesh([[0, 0], [0.24, 0.08], [0.32, 0.42], [0.24, 0.76], [0, 0.84]], 10), [px + pw * 0.26, 6.15, pz + 2.5])
    );
  }
  // 5-tier pagoda tower at `[39, 0, -(PITCH_HZ + 22)]`
  const pgX = 39;
  const pgZ = -(PITCH_HZ + 22);
  for (let t = 0; t < 5; t += 1) {
    const s = 1 - t * 0.13;
    const py = 2.8 + t * 3.1;
    vermilionTimber.push(place(box(5.2 * s, 2.7, 5.2 * s, 0.06), [pgX, py - 1.2, pgZ]));
    kawaraRoofs.push(place(buildCurvedKawaraRoofMesh(7.6 * s, 7.6 * s, 1.45), [pgX, py, pgZ]));
  }
  goldFinials.push(tube([[pgX, 16.5, pgZ], [pgX, 20.4, pgZ]], [0.16, 0.05], 8, true));

  // Cherry blossom (sakura) & autumn crimson maple (momiji) trees
  const trunks: RawMesh[] = [];
  const sakuraCanopies: RawMesh[] = [];
  const mapleCanopies: RawMesh[] = [];
  const treeSpots = [
    [-43, -(PITCH_HZ + 13), true, 13],
    [-36, -(PITCH_HZ + 16), false, 21],
    [34, -(PITCH_HZ + 14), true, 33],
    [45, -(PITCH_HZ + 15), false, 41]
  ] as const;
  for (const [tx, tz, isSakura, sd] of treeSpots) {
    trunks.push(
      tube([[tx, 0, tz], [tx + 0.25, 2.1, tz - 0.1], [tx - 0.15, 4.1, tz + 0.15]], [0.34, 0.24, 0.15], 7, true)
    );
    const canopy = place(layeredCanopyMesh({ radius: 3.3, height: 3.4, puffs: 9, seed: sd }), [tx, 3.6, tz]);
    if (isSakura) sakuraCanopies.push(canopy);
    else mapleCanopies.push(canopy);
  }

  return [
    assembleSlots(
      "fc-venue-kyoto-pavilions",
      [
        { mesh: combineRaw(kawaraRoofs), material: material.ceramic({ name: "kawara glazed roof tile", color: "#232a35", roughness: 0.34 }) },
        { mesh: combineRaw(vermilionTimber), material: material.lacquer({ name: "kyoto vermilion pillar", color: "#b63228", roughness: 0.24, clearcoat: 0.72, clearcoatRoughness: 0.14 }) },
        { mesh: combineRaw(goldFinials), material: FC_MAT.trophyGoldTrim },
        { mesh: combineRaw(lanterns), material: practicalGlow("kyoto chochin lantern", "#ffb668", 1.35) }
      ],
      { castShadow: false, receiveShadow: true }
    ),
    assembleSlots(
      "fc-venue-kyoto-trees",
      [
        { mesh: combineRaw(trunks), material: material.matteClay({ name: "kyoto cedar bark", color: "#4d3526", roughness: 0.88 }) },
        { mesh: combineRaw(sakuraCanopies), material: material.matteClay({ name: "sakura blossom crown", color: "#f2b8cc", roughness: 0.78 }) },
        { mesh: combineRaw(mapleCanopies), material: material.matteClay({ name: "momiji crimson crown", color: "#c93b2b", roughness: 0.78 }) }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Subdivided ocean mesh behind Lagos Beach (z = -40.5..-220, x = -210..210) for vertex swell & Sierra coastal lagoon optics. */
function buildLagosLagoonMesh(): RawMesh {
  const nx = 44;
  const nz = 32;
  const x0 = -210;
  const x1 = 210;
  const z0 = -40.5;
  const z1 = -220;
  const y = -0.012;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= nz; j += 1) {
    const v = j / nz;
    const z = z0 + (z1 - z0) * v;
    for (let i = 0; i <= nx; i += 1) {
      const u = i / nx;
      const x = x0 + (x1 - x0) * u;
      positions.push(x, y, z);
      normals.push(0, 1, 0);
      uvs.push(u, v);
    }
  }
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return { positions, normals, uvs, indices };
}

/** Lagos: Vibrant angled sun-louvre canopy stands, coastal palm colonnades, Sierra coastal lagoon bay & Marina skyline towers. */
function buildLagosBackdropNodes(accentHex: string): AuraNodeBuilder<AuraSceneNode>[] {
  const rakerSteel: RawMesh[] = [];
  const louvreGold: RawMesh[] = [];
  const louvreTeal: RawMesh[] = [];
  for (let b = -3; b <= 3; b += 1) {
    const bx = b * 10.5;
    const bz = -(PITCH_HZ + 13.8);
    rakerSteel.push(
      tube([[bx, 0, bz - 2.2], [bx, 9.4, bz - 1.6], [bx, 10.8, bz + 3.2]], [0.22, 0.18, 0.13], 7, true)
    );
    for (let l = 0; l < 6; l += 1) {
      const blade = place(box(9.8, 0.12, 0.72, 0.02), [bx, 9.55 + l * 0.22, bz - 1.1 + l * 0.72], [0.28, 0, 0]);
      if ((b + l) % 2 === 0) louvreGold.push(blade);
      else louvreTeal.push(blade);
    }
  }

  // Coastal palm colonnade + Marina / Victoria Island skyline towers
  const palmTrunks: RawMesh[] = [];
  const palmFronds: RawMesh[] = [];
  for (let i = 0; i < 8; i += 1) {
    const px = -44 + i * 12.6;
    const pz = -(PITCH_HZ + 19.5) - (i % 2) * 2.4;
    const lean = (i % 2 === 0 ? 1 : -1) * 0.85;
    palmTrunks.push(tube([[px, 0, pz], [px + lean * 0.5, 4.6, pz + 0.3], [px + lean, 8.8, pz + 0.5]], [0.3, 0.21, 0.14], 7, true));
    for (let f = 0; f < 7; f += 1) {
      const a = (f / 7) * TAU + i * 0.4;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      palmFronds.push(
        tube(
          [
            [px + lean, 8.8, pz + 0.5],
            [px + lean + cx * 1.9, 9.35, pz + 0.5 + cz * 1.9],
            [px + lean + cx * 3.3, 8.05, pz + 0.5 + cz * 3.3]
          ],
          [0.12, 0.16, 0.04],
          5,
          true
        )
      );
    }
  }

  const towersConcrete: RawMesh[] = [];
  const towersGlass: RawMesh[] = [];
  const towerBeacons: RawMesh[] = [];
  for (const [tx, tz, tw, th] of [
    [-38, -(PITCH_HZ + 34), 6.8, 26],
    [-19, -(PITCH_HZ + 38), 7.6, 33],
    [4, -(PITCH_HZ + 40), 8.4, 38],
    [24, -(PITCH_HZ + 36), 7.2, 29],
    [41, -(PITCH_HZ + 33), 6.4, 24]
  ] as const) {
    towersConcrete.push(place(box(tw, th, tw * 0.78, 0.12), [tx, th * 0.5, tz]));
    towersGlass.push(place(box(tw * 0.86, th * 0.84, tw * 0.82, 0.06), [tx, th * 0.5 + 0.6, tz]));
    towerBeacons.push(place(box(tw * 0.55, 0.35, 0.24, 0.02), [tx, th + 0.2, tz + tw * 0.36]));
  }

  return [
    assembleSlots(
      "fc-venue-lagos-louvres",
      [
        { mesh: combineRaw(rakerSteel), material: FC_MAT.darkSteel },
        { mesh: combineRaw(louvreGold), material: accentCarPaint("lagos sun louvre gold", accentHex) },
        { mesh: combineRaw(louvreTeal), material: material.carPaint({ name: "lagos lagoon louvre", color: "#15857a", roughness: 0.24, clearcoat: 0.78 }) }
      ],
      { castShadow: false, receiveShadow: true }
    ),
    assembleSlots(
      "fc-venue-lagos-palms-skyline",
      [
        { mesh: combineRaw(palmTrunks), material: material.matteClay({ name: "coconut palm trunk", color: "#6f4e36", roughness: 0.86 }) },
        { mesh: combineRaw(palmFronds), material: material.matteClay({ name: "coastal palm frond", color: "#2d6e38", roughness: 0.72 }) },
        { mesh: combineRaw(towersConcrete), material: material.matteClay({ name: "marina limestone tower", color: "#d8cbb8", roughness: 0.68 }) },
        { mesh: combineRaw(towersGlass), material: FC_MAT.polycarbonateRoof },
        { mesh: combineRaw(towerBeacons), material: practicalGlow("marina crown light", "#ffd27d", 1.15) }
      ],
      { castShadow: false, receiveShadow: false }
    ),
    geometry.custom(mergeRawMeshes([buildLagosLagoonMesh()]), {
      name: "fc-venue-lagos-lagoon",
      material: material.custom(sierraCoastalLagoonShaderSpec()),
      castShadow: false,
      receiveShadow: false
    })
  ];
}

/**
 * Favela: Terraced pastel hillside houses, blue rooftop water tanks, festoon string lights,
 * and distant Corcovado / Christ-peak granite horizon.
 * Strictly outside pitch bounds and `z` well clear of `[-3.8, 3.8]` goal mouths!
 */
function buildFavelaBackdropNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const stuccoCoral: RawMesh[] = [];
  const stuccoOchre: RawMesh[] = [];
  const stuccoTeal: RawMesh[] = [];
  const tinRoofs: RawMesh[] = [];
  const waterTanks: RawMesh[] = [];
  const warmWindows: RawMesh[] = [];

  const tankProto = latheMesh([[0, 0], [0.62, 0], [0.68, 0.78], [0.72, 0.84], [0.58, 0.96], [0, 0.98]], 12);

  // Stepped hillside rows strictly behind the far north cage (`z <= -(PITCH_HZ + 6.8)`)
  for (let row = 0; row < 3; row += 1) {
    const count = 11;
    for (let i = 0; i < count; i += 1) {
      const seed = row * 31 + i * 17;
      const hx = -34 + i * 6.8 + (hash01(seed) - 0.5) * 1.1;
      const hz = -(PITCH_HZ + 7.4 + row * 5.4) + (hash01(seed + 3) - 0.5) * 0.9;
      const baseY = row * 3.2;
      const h = 3.6 + hash01(seed + 7) * 2.1;
      const w = 4.6 + hash01(seed + 11) * 1.2;
      const d = 4.1;
      const body = place(box(w, h + baseY, d, 0.06), [hx, (h + baseY) * 0.5, hz]);
      const bucket = (i + row) % 3;
      if (bucket === 0) stuccoCoral.push(body);
      else if (bucket === 1) stuccoOchre.push(body);
      else stuccoTeal.push(body);

      tinRoofs.push(place(box(w + 0.36, 0.14, d + 0.42, 0.02), [hx, baseY + h + 0.08, hz], [0.08, 0, 0]));
      warmWindows.push(place(box(0.85, 0.72, 0.08, 0.01), [hx - w * 0.2, baseY + h * 0.62, hz + d * 0.5 + 0.03]));
      if ((i + row) % 2 === 0) {
        waterTanks.push(place(tankProto, [hx + w * 0.2, baseY + h + 0.14, hz - 0.3]));
      }
    }
  }

  // Catenary festoon string lights high above the north street apron (`z = -(PITCH_HZ + 4.8)`)
  const cables: RawMesh[] = [];
  const bulbs: RawMesh[] = [];
  for (let span = -2; span <= 1; span += 1) {
    const x0 = span * 15;
    const x1 = (span + 1) * 15;
    const pts: V3[] = [];
    for (let s = 0; s <= 8; s += 1) {
      const u = s / 8;
      const sag = Math.sin(u * Math.PI) * 0.85;
      const bx = x0 + (x1 - x0) * u;
      const by = 6.2 - sag;
      const bz = -(PITCH_HZ + 4.9);
      pts.push([bx, by, bz]);
      if (s > 0 && s < 8) bulbs.push(place(icosphereFacetMesh(0.11, 0, 0, s), [bx, by - 0.08, bz]));
    }
    cables.push(tube(pts, 0.022, 5, true));
  }

  // Distant Corcovado granite peak + hilltop monument silhouette at `[18, 0, -(PITCH_HZ + 46)]`
  const peakX = 18;
  const peakZ = -(PITCH_HZ + 46);
  const corcovadoPeak = place(stratifiedCliffMesh({ radiusX: 16, radiusZ: 12, height: 32, terraces: 6, seed: 83 }), [peakX, -0.5, peakZ]);
  const monumentStone = combineRaw([
    place(box(2.4, 1.8, 2.4, 0.06), [peakX, 32.1, peakZ]),
    place(box(1.15, 4.8, 0.9, 0.06), [peakX, 35.2, peakZ]),
    place(box(4.4, 0.62, 0.72, 0.05), [peakX, 36.4, peakZ]),
    place(latheMesh([[0.34, 0], [0.3, 0.38], [0.42, 0.72], [0.38, 1.12], [0, 1.24]], 12), [peakX, 37.35, peakZ])
  ]);

  return [
    geometry.custom(mergeRawMeshes([corcovadoPeak]), {
      name: "fc-venue-favela-corcovado",
      material: pairedStrataMaterial({
        colors: ["#3b3f46", "#29382c", "#52555c", "#314533", "#686a70"],
        heightRange: [0, 32],
        bands: 9,
        roughness: 0.84
      }),
      castShadow: false,
      receiveShadow: false
    }),
    assembleSlots(
      "fc-venue-favela-hillside",
      [
        { mesh: combineRaw(stuccoCoral), material: material.matteClay({ name: "favela coral stucco", color: "#d96b52", roughness: 0.84 }) },
        { mesh: combineRaw(stuccoOchre), material: material.matteClay({ name: "favela ochre stucco", color: "#dfb14b", roughness: 0.84 }) },
        { mesh: combineRaw(stuccoTeal), material: material.matteClay({ name: "favela turquoise stucco", color: "#3b9aa8", roughness: 0.84 }) },
        { mesh: combineRaw(tinRoofs), material: FC_MAT.anodizedSilver },
        { mesh: combineRaw(waterTanks), material: material.carPaint({ name: "polyethylene water tank blue", color: "#1d6fd6", roughness: 0.32, clearcoat: 0.55 }) },
        { mesh: monumentStone, material: material.matteClay({ name: "soapstone monument", color: "#d8dad4", roughness: 0.68 }) },
        { mesh: combineRaw(cables), material: FC_MAT.blackRubber },
        { mesh: combineRaw([...warmWindows, ...bulbs]), material: practicalGlow("favela festoon & windows", "#ffbe6b", 1.3) }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Uyuni: Andean Cordillera salt-rimmed volcanic horizon & carved salt-block viewing pavilions. */
function buildUyuniBackdropNodes(accentHex: string): AuraNodeBuilder<AuraSceneNode>[] {
  const andeanPeaks = combineRaw([
    place(stratifiedCliffMesh({ radiusX: 24, radiusZ: 14, height: 22, terraces: 5, seed: 91 }), [-34, -0.4, -(PITCH_HZ + 42)]),
    place(stratifiedCliffMesh({ radiusX: 28, radiusZ: 16, height: 26, terraces: 6, seed: 107 }), [22, -0.4, -(PITCH_HZ + 45)])
  ]);
  const saltBlocks: RawMesh[] = [];
  const beacons: RawMesh[] = [];
  for (const px of [-20, 0, 20]) {
    saltBlocks.push(
      place(box(8.4, 0.9, 3.2, 0.06), [px, 0.45, -(PITCH_HZ + 8.6)]),
      place(box(7.2, 0.32, 3.6, 0.04), [px, 3.2, -(PITCH_HZ + 8.6)]),
      tube([[px - 3.2, 0.9, -(PITCH_HZ + 8.6)], [px - 3.2, 3.1, -(PITCH_HZ + 8.6)]], 0.16, 7, true),
      tube([[px + 3.2, 0.9, -(PITCH_HZ + 8.6)], [px + 3.2, 3.1, -(PITCH_HZ + 8.6)]], 0.16, 7, true)
    );
    beacons.push(place(box(1.8, 0.12, 0.16, 0.02), [px, 3.42, -(PITCH_HZ + 6.9)]));
  }
  return [
    geometry.custom(mergeRawMeshes([andeanPeaks]), {
      name: "fc-venue-uyuni-cordillera",
      material: pairedStrataMaterial({
        colors: ["#8e6d68", "#b5968a", "#e8eef5", "#765a58", "#f3f7fc"],
        heightRange: [0, 26],
        bands: 9,
        roughness: 0.78,
        slope: { flatColor: "#f3f7fc", angle: 40, blend: 18 }
      }),
      castShadow: false,
      receiveShadow: false
    }),
    assembleSlots(
      "fc-venue-uyuni-pavilions",
      [
        { mesh: combineRaw(saltBlocks), material: material.ceramic({ name: "carved halite salt block", color: "#eef4fa", roughness: 0.42 }) },
        { mesh: combineRaw(beacons), material: practicalGlow("uyuni expedition beacon", accentHex, 1.1) }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Dispatches the bespoke multi-material architectural backdrop for `venue` (memoized per venue + accent). */
export function buildVenueBackdropNodes(venue: VenueId, accentHex: string): AuraNodeBuilder<AuraSceneNode>[] {
  return memo(`venue-backdrop:${venue}:${accentHex}`, () => {
    switch (venue) {
      case "munich":
        return buildMunichBackdropNodes(accentHex);
      case "glacier":
        return buildGlacierBackdropNodes(accentHex);
      case "kyoto":
        return buildKyotoBackdropNodes();
      case "lagos":
        return buildLagosBackdropNodes(accentHex);
      case "favela":
        return buildFavelaBackdropNodes();
      case "uyuni":
        return buildUyuniBackdropNodes(accentHex);
    }
  });
}

/* ========================================================================== */
/* Section 9 — Sculpted Multi-Material Articulated Footballer, Keeper,        */
/*             Referee & Front-Row Supporter Rigs (Zero External GLBs)        */
/* ========================================================================== */

export const FOOTBALLER_CANONICAL_HEIGHT = 1.891;
export const GOALKEEPER_CANONICAL_HEIGHT = 1.899;

export const FOOTBALLER_JOINT_SUFFIXES = [
  "pelvis",
  "chest",
  "head",
  "arm-l",
  "forearm-l",
  "arm-r",
  "forearm-r",
  "leg-l",
  "calf-l",
  "boot-l",
  "leg-r",
  "calf-r",
  "boot-r"
] as const;

export type FootballerJointSuffix = (typeof FOOTBALLER_JOINT_SUFFIXES)[number];

export interface FootballerBuildSpec {
  readonly shirt: string;
  readonly shorts: string;
  readonly socks: string;
  readonly skin: string;
  readonly trim?: string;
  readonly boots?: string;
  readonly targetHeight: number;
  readonly isKeeper?: boolean;
  readonly isReferee?: boolean;
  readonly isCaptain?: boolean;
  readonly isFan?: boolean;
  readonly powerFrame?: boolean;
  readonly fabricRim?: { readonly color: string; readonly power: number; readonly intensity: number };
}

type Euler3 = readonly [number, number, number];

export interface FootballerJointPose {
  readonly pelvisOffsetY: number;
  readonly pelvisOffsetZ: number;
  readonly pelvis: Euler3;
  readonly chest: Euler3;
  readonly head: Euler3;
  readonly armL: Euler3;
  readonly forearmL: Euler3;
  readonly armR: Euler3;
  readonly forearmR: Euler3;
  readonly legL: Euler3;
  readonly calfL: Euler3;
  readonly bootL: Euler3;
  readonly legR: Euler3;
  readonly calfR: Euler3;
  readonly bootR: Euler3;
}

export interface FootballerPoseInput {
  readonly clip: string;
  readonly phase: number;
  readonly duration: number;
  readonly isKeeper?: boolean;
  readonly celebrateKind?: number;
  readonly celebrateT?: number;
  readonly diveDir?: number;
  readonly yaw?: number;
}

const fcUnitIcosphereCache = new Map<number, TypedRawMesh>();

/**
 * Exact analytic-normal subdivided icosphere (`detail = 3` -> 642 verts, 1280 smooth triangles)
 * with unit radial normals (`analyticNormals: true`) for crisp expressive eyes & seamless joint condyles.
 */
function smoothSphereDetail3(radius: number, detail = 3): RawMesh {
  let unit = fcUnitIcosphereCache.get(detail);
  if (!unit) {
    const phi = (1 + Math.sqrt(5)) * 0.5;
    const baseVerts: [number, number, number][] = [
      [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
      [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
      [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]
    ].map(([x, y, z]) => {
      const l = Math.hypot(x, y, z);
      return [x / l, y / l, z / l];
    });
    let tris: [number, number, number][] = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
    ];
    for (let pass = 0; pass < detail; pass += 1) {
      const midCache = new Map<string, number>();
      const mid = (i0: number, i1: number): number => {
        const k = i0 < i1 ? `${i0}:${i1}` : `${i1}:${i0}`;
        const hit = midCache.get(k);
        if (hit !== undefined) return hit;
        const a = baseVerts[i0]!;
        const b = baseVerts[i1]!;
        const mx = a[0] + b[0];
        const my = a[1] + b[1];
        const mz = a[2] + b[2];
        const l = Math.hypot(mx, my, mz) || 1;
        const idx = baseVerts.length;
        baseVerts.push([mx / l, my / l, mz / l]);
        midCache.set(k, idx);
        return idx;
      };
      const next: [number, number, number][] = [];
      for (const [a, b, c] of tris) {
        const ab = mid(a, b);
        const bc = mid(b, c);
        const ca = mid(c, a);
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      }
      tris = next;
    }
    const vCount = baseVerts.length;
    const positions = new Float32Array(vCount * 3);
    const normals = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    for (let i = 0; i < vCount; i += 1) {
      const [nx, ny, nz] = baseVerts[i]!;
      positions[i * 3] = nx;
      positions[i * 3 + 1] = ny;
      positions[i * 3 + 2] = nz;
      normals[i * 3] = nx;
      normals[i * 3 + 1] = ny;
      normals[i * 3 + 2] = nz;
      uvs[i * 2] = 0.5 + Math.atan2(nx, nz) / (Math.PI * 2);
      uvs[i * 2 + 1] = 0.5 + Math.asin(Math.max(-1, Math.min(1, ny))) / Math.PI;
    }
    const indices = new Uint32Array(tris.length * 3);
    for (let i = 0; i < tris.length; i += 1) {
      const [a, b, c] = tris[i]!;
      indices[i * 3] = a;
      indices[i * 3 + 1] = b;
      indices[i * 3 + 2] = c;
    }
    unit = { positions, normals, uvs, indices, analyticNormals: true };
    fcUnitIcosphereCache.set(detail, unit);
  }
  const scaled = new Float32Array(unit.positions.length);
  for (let i = 0; i < unit.positions.length; i += 1) {
    scaled[i] = unit.positions[i]! * radius;
  }
  return typedToRawMesh({
    positions: scaled,
    normals: unit.normals.slice(),
    uvs: unit.uvs.slice(),
    indices: unit.indices.slice(),
    analyticNormals: true
  });
}

function fcSmoothFair(src: RawMesh, iterations = 3): RawMesh {
  if (src.analyticNormals) return src;
  return taubinSmoothMesh(src, iterations);
}

/** C^2 cubic smooth minimum for seamless organic SDF muscle/facial/jersey blending. */
function fcSmin(a: number, b: number, k: number): number {
  if (k <= 1e-5) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * h * k * (1 / 6);
}

function fcSmax(a: number, b: number, k: number): number {
  return -fcSmin(-a, -b, k);
}

function fcSdEllipsoid(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number
): number {
  const px = x - cx;
  const py = y - cy;
  const pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / Math.max(1e-6, k1);
}

function fcSdTaperedCapsule(
  x: number,
  y: number,
  z: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  ra: number,
  rb: number
): number {
  const pax = x - ax;
  const pay = y - ay;
  const paz = z - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baba = Math.max(1e-6, bax * bax + bay * bay + baz * baz);
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / baba));
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}


interface FcLimbStation {
  readonly p: V3;
  readonly r: number;
}

interface FcLimbBlob {
  readonly c: V3;
  readonly r: V3;
  readonly k: number;
}

/**
 * Bakes one continuous athlete limb skin from a G^1 smooth-min chain of tapered capsules plus ellipsoidal
 * condyle / muscle-belly blobs (`sculptOrganicSdfMesh`, analytic SDF normals). Replaces the old
 * "anatomical loft + raw icosphere joint ball" pairs, so elbows, knees, wrists and ankles are one smooth
 * surface with no faceted sphere silhouettes. Memoized by callers; never re-sculpted per frame.
 */
function fcSculptLimbSdf(opts: {
  readonly stations: readonly FcLimbStation[];
  readonly blobs?: readonly FcLimbBlob[];
  readonly k?: number;
  readonly clipBelowY?: number;
  readonly clipAboveY?: number;
  readonly folds?: { readonly count: number; readonly amp: number; readonly yLow: number; readonly yHigh: number };
  readonly voxel?: number;
}): RawMesh {
  const stations = opts.stations;
  const blobs = opts.blobs ?? [];
  const k = opts.k ?? 0.02;
  const voxel = opts.voxel ?? 0.0135;
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const grow = (c: V3, r: readonly [number, number, number]): void => {
    for (let a = 0; a < 3; a += 1) {
      lo[a] = Math.min(lo[a]!, c[a]! - r[a]! - 0.012);
      hi[a] = Math.max(hi[a]!, c[a]! + r[a]! + 0.012);
    }
  };
  for (const st of stations) grow(st.p, [st.r, st.r, st.r]);
  for (const b of blobs) grow(b.c, b.r);
  if (opts.clipBelowY !== undefined) lo[1] = Math.max(lo[1], opts.clipBelowY - 0.012);
  if (opts.clipAboveY !== undefined) hi[1] = Math.min(hi[1], opts.clipAboveY + 0.012);
  const res = [0, 1, 2].map((a) => Math.max(12, Math.min(72, Math.ceil((hi[a]! - lo[a]!) / voxel) + 4))) as [number, number, number];
  return sculptOrganicSdfMesh({
    boundsMin: lo,
    boundsMax: hi,
    resolution: res,
    taubinIterations: 6,
    projectToIso: 0.94,
    evaluate: (x, y, z) => {
      let d = Infinity;
      for (let i = 0; i + 1 < stations.length; i += 1) {
        const a = stations[i]!;
        const b = stations[i + 1]!;
        const seg = fcSdTaperedCapsule(x, y, z, a.p[0], a.p[1], a.p[2], b.p[0], b.p[1], b.p[2], a.r, b.r);
        d = d === Infinity ? seg : fcSmin(d, seg, k);
      }
      for (const b of blobs) {
        d = fcSmin(d, fcSdEllipsoid(x, y, z, b.c[0], b.c[1], b.c[2], b.r[0], b.r[1], b.r[2]), b.k);
      }
      const f = opts.folds;
      if (f && y >= f.yLow && y <= f.yHigh) {
        const w = 1 - (y - f.yLow) / Math.max(1e-4, f.yHigh - f.yLow);
        d -= f.amp * w * w * 0.5 * (1 + Math.cos(f.count * Math.atan2(z, x)));
      }
      if (opts.clipBelowY !== undefined) d = fcSmax(d, opts.clipBelowY - y, 0.004);
      if (opts.clipAboveY !== undefined) d = fcSmax(d, y - opts.clipAboveY, 0.004);
      return d;
    }
  });
}

function ovalRing(cx: number, y: number, cz: number, rx: number, rz: number, n = 14): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * TAU;
    pts.push([cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz]);
  }
  return pts;
}

function idSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const combineSafe = (parts: readonly RawMesh[]): RawMesh =>
  parts.length === 1 ? parts[0]! : combineRaw(parts);

/** Subtle neutral-white vertex shading gradient so `bakeMeshCavityAO(..., 0.24)` accentuates athletic drape & muscle planes. */
function shadeNeutralForm(mesh: RawMesh, yLow: number, yHigh: number, topBoost = 0.04, bottomShade = 0.07): RawMesh {
  const span = Math.max(0.001, yHigh - yLow);
  return paintMeshColors(mesh, ([_x, y, _z], [_nx, ny, nz]) => {
    const t = Math.max(0, Math.min(1, (y - yLow) / span));
    const directional = 1 - bottomShade * (1 - t) + topBoost * t + Math.max(0, ny) * 0.025 + Math.max(0, nz) * 0.02;
    const v = Math.max(0.84, Math.min(1.06, directional));
    return [v, v, v, 1];
  });
}

/** Contoured anatomical/garment cross-section ring with optional front pectoral/shin prominence and side flare. */
function contouredRing(
  cx: number,
  y: number,
  cz: number,
  rx: number,
  rz: number,
  n = 16,
  frontBulge = 0,
  backTuck = 0
): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const zMod = sa > 0 ? frontBulge * sa * sa : -backTuck * sa * sa;
    pts.push([cx + ca * rx, y, cz + sa * rz + zMod]);
  }
  return pts;
}

/**
 * Builds the sculpted athletic shorts pelvis saddle + ribbed elastic waistband + drawstring (`pelvis` pivot at y = 0.96).
 * ZERO sphere hip-joint balls: contoured flared shorts saddle seamlessly covers `[±hipX, -0.02, 0]` with all edges <= 0.08 m.
 */
function buildFootballerPelvisParts(power: boolean): { shorts: RawMesh; trim: RawMesh } {
  const wScale = power ? 1.06 : 1.0;
  // 5 closely spaced sculpted garment stations (subdivided + Taubin faired -> max triangle edge ~0.04 m, well below 0.22 m skin-repair guard)
  const pelvisSaddle = fcSmoothFair(
    subdivideSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.105, rx: 0.168 * wScale, rz: 0.118 * wScale, z: -0.004, folds: 5, foldAmp: 0.014, superellipseN: 2.16 },
          { y: -0.052, rx: 0.164 * wScale, rz: 0.115 * wScale, z: -0.003, folds: 5, foldAmp: 0.011, superellipseN: 2.18 },
          { y: 0.002, rx: 0.157 * wScale, rz: 0.110 * wScale, z: -0.001, superellipseN: 2.18 },
          { y: 0.052, rx: 0.150 * wScale, rz: 0.104 * wScale, z: 0.001, superellipseN: 2.16 },
          { y: 0.096, rx: 0.145 * wScale, rz: 0.100 * wScale, z: 0.002, superellipseN: 2.15 }
        ],
        { ringPoints: 20, capEnds: true, smoothPasses: 4 }
      ),
      1,
      0.46
    ),
    4
  );
  const waistband = fcSmoothFair(
    loftSectionsMesh(
      [
        contouredRing(0, 0.055, 0.001, 0.153 * wScale, 0.107 * wScale, 20, 0.004, 0.006),
        contouredRing(0, 0.076, 0.002, 0.152 * wScale, 0.106 * wScale, 20, 0.004, 0.005),
        contouredRing(0, 0.096, 0.002, 0.148 * wScale, 0.103 * wScale, 20, 0.003, 0.004)
      ],
      false,
      false
    ),
    3
  );
  const drawstring = combineSafe([
    tube(
      [
        [-0.014, 0.078, 0.109 * wScale],
        [-0.022, 0.042, 0.114 * wScale],
        [-0.018, 0.012, 0.112 * wScale]
      ],
      0.0045,
      6,
      false
    ),
    tube(
      [
        [0.014, 0.078, 0.109 * wScale],
        [0.022, 0.044, 0.114 * wScale],
        [0.019, 0.015, 0.112 * wScale]
      ],
      0.0045,
      6,
      false
    )
  ]);
  return {
    shorts: bakeMeshCavityAO(shadeNeutralForm(pelvisSaddle, -0.11, 0.10, 0.03, 0.08), 0.24),
    trim: bakeMeshCavityAO(combineSafe([waistband, drawstring]), 0.24)
  };
}

/**
 * Builds the C^1 analytic-normal sculpted V-taper match jersey torso, modern folded V-neck collar,
 * integrated trapezius/deltoid shoulder yoke, shoulder racing stripes & sculpted shield crest badge.
 */
function buildFootballerChestParts(opts: {
  power: boolean;
  isKeeper: boolean;
  isReferee: boolean;
  isCaptain: boolean;
}): { jersey: RawMesh; trim: RawMesh; dark: RawMesh; gold: RawMesh } {
  const w = opts.power ? 1.07 : 1.0;
  // Shared memoized C^1 analytic-normal V-taper athletic jersey (`sculptOrganicSdfMesh`, `taubinIterations: 7, projectToIso: 0.94`)
  const bakedTorso = memo(`fc-ath-v3-chest-jersey:${opts.power ? 1 : 0}`, () => {
    const torso = sculptOrganicSdfMesh({
      boundsMin: [-0.26 * w, -0.055, -0.155 * w],
      boundsMax: [0.26 * w, 0.525, 0.165 * w],
      resolution: [20, 22, 20],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const ax = Math.abs(x);
        const waist = fcSdEllipsoid(x, y, z, 0, 0.045, 0.002, 0.146 * w, 0.095, 0.102 * w);
        const chest = fcSdEllipsoid(x, y, z, 0, 0.285, 0.008, 0.184 * w, 0.165, 0.122 * w);
        const pecs = fcSdEllipsoid(ax, y, z, 0.068 * w, 0.325, 0.046 * w, 0.088 * w, 0.072, 0.082 * w);
        const lats = fcSdEllipsoid(ax, y, z, 0.118 * w, 0.265, -0.012 * w, 0.084 * w, 0.135, 0.088 * w);
        const yoke = fcSdTaperedCapsule(ax, y, z, 0, 0.435, 0, 0.205 * w, 0.405, 0, 0.082, 0.058);
        const traps = fcSdTaperedCapsule(ax, y, z, 0, 0.482, -0.002, 0.135 * w, 0.435, 0, 0.072, 0.056);
        const collarOpening = fcSdEllipsoid(x, y, z, 0, 0.505, 0.018, 0.056, 0.032, 0.058);
        let d = fcSmin(waist, chest, 0.042);
        d = fcSmin(d, pecs, 0.032);
        d = fcSmin(d, lats, 0.036);
        d = fcSmin(d, yoke, 0.032);
        d = fcSmin(d, traps, 0.028);
        d = fcSmax(d, -collarOpening, 0.012);
        return d;
      }
    });
    return bakeMeshCavityAO(shadeNeutralForm(torso, -0.04, 0.50, 0.05, 0.08), 0.24);
  });

  // Tailored folded rib-knit V-neck collar + front V-placket insert
  const collarStand = fcSmoothFair(
    subdivideSmoothMesh(
      loftSectionsMesh(
        [
          contouredRing(0, 0.462, 0.004, 0.092, 0.086, 20, 0.006, 0.002),
          contouredRing(0, 0.488, 0.003, 0.086, 0.082, 20, 0.004, 0.002),
          contouredRing(0, 0.508, -0.002, 0.076, 0.074, 20, 0.002, 0.002)
        ],
        false,
        false
      ),
      1,
      0.42
    ),
    3
  );
  const vPlacket = fcSmoothFair(
    subdivideSmoothMesh(
      place(bevelBoxMesh(0.036, 0.088, 0.016, 0.005), [0, 0.422, 0.106 * w], [-0.22, 0, 0]),
      1,
      0.4
    ),
    3
  );

  // Twin contoured shoulder racing stripes hugging the trapezius slope (`flatShaded = false`)
  const buildShoulderTape = (sign: 1 | -1, zShift: number): RawMesh =>
    fcSmoothFair(
      loftSectionsMesh(
        [
          [
            [sign * 0.084, 0.488, zShift - 0.009],
            [sign * 0.084, 0.488, zShift + 0.009],
            [sign * 0.084, 0.494, zShift + 0.009],
            [sign * 0.084, 0.494, zShift - 0.009]
          ],
          [
            [sign * 0.156 * w, 0.462, zShift - 0.009],
            [sign * 0.156 * w, 0.462, zShift + 0.009],
            [sign * 0.156 * w, 0.468, zShift + 0.009],
            [sign * 0.156 * w, 0.468, zShift - 0.009]
          ],
          [
            [sign * 0.222 * w, 0.426, zShift - 0.009],
            [sign * 0.222 * w, 0.426, zShift + 0.009],
            [sign * 0.222 * w, 0.432, zShift + 0.009],
            [sign * 0.222 * w, 0.432, zShift - 0.009]
          ]
        ],
        true,
        false
      ),
      2
    );

  const stripes: RawMesh[] = [
    buildShoulderTape(1, -0.014),
    buildShoulderTape(1, 0.014),
    buildShoulderTape(-1, -0.014),
    buildShoulderTape(-1, 0.014)
  ];

  // Sculpted 5-point shield club crest badge on left chest + manufacturer mark on right chest
  const shieldPoly: V2[] = [
    [-0.020, 0.024],
    [0.020, 0.024],
    [0.022, -0.004],
    [0, -0.026],
    [-0.022, -0.004]
  ];
  const crestOuter = place(
    extrudePolygonMesh(shieldPoly, 0.010, 0.0025, true),
    [-0.074 * w, 0.334, 0.126 * w],
    [-0.10, -0.16, 0]
  );
  const crestInner = place(
    bevelBoxMesh(0.024, 0.026, 0.012, 0.003),
    [-0.074 * w, 0.335, 0.129 * w],
    [-0.10, -0.16, 0]
  );
  const kitMakerMark = place(
    bevelBoxMesh(0.026, 0.012, 0.010, 0.003),
    [0.074 * w, 0.338, 0.125 * w],
    [-0.10, 0.16, 0.22]
  );

  // Breathable side seam trim piping & hem cuff
  const sidePipingL = tube(
    [
      [0.144 * w, 0.00, 0],
      [0.160 * w, 0.16, 0],
      [0.184 * w, 0.31, 0]
    ],
    0.005,
    5,
    false
  );
  const sidePipingR = tube(
    [
      [-0.144 * w, 0.00, 0],
      [-0.160 * w, 0.16, 0],
      [-0.184 * w, 0.31, 0]
    ],
    0.005,
    5,
    false
  );

  const trimParts: RawMesh[] = [collarStand, vPlacket, ...stripes, crestInner, kitMakerMark, sidePipingL, sidePipingR];
  const darkParts: RawMesh[] = [];
  const goldParts: RawMesh[] = [crestOuter];

  if (opts.isReferee) {
    // Referee breast pocket, card tab & whistle lanyard
    darkParts.push(
      place(bevelBoxMesh(0.052, 0.058, 0.012, 0.003), [-0.068, 0.315, 0.126]),
      tube(
        [
          [-0.042, 0.475, 0.058],
          [-0.02, 0.382, 0.118],
          [0, 0.355, 0.128],
          [0.02, 0.382, 0.118],
          [0.042, 0.475, 0.058]
        ],
        0.005,
        5,
        false
      )
    );
    goldParts.push(place(bevelBoxMesh(0.022, 0.018, 0.024, 0.004), [0, 0.348, 0.132]));
  } else if (opts.isKeeper) {
    // Sculpted padded chest/rib impact panels on goalkeeper jersey
    trimParts.push(
      subdivideSmoothMesh(place(bevelBoxMesh(0.14 * w, 0.024, 0.014, 0.005), [0, 0.275, 0.126 * w]), 1, 0.4),
      subdivideSmoothMesh(place(bevelBoxMesh(0.12 * w, 0.024, 0.014, 0.005), [0, 0.225, 0.120 * w]), 1, 0.4)
    );
  }
  if (opts.isCaptain) {
    const capStar = place(bevelBoxMesh(0.016, 0.016, 0.014, 0.003), [-0.074 * w, 0.368, 0.126 * w], [-0.10, -0.16, Math.PI * 0.25]);
    goldParts.push(capStar);
  }

  return {
    jersey: bakedTorso,
    trim: bakeMeshCavityAO(combineSafe(trimParts), 0.24),
    dark: darkParts.length > 0 ? bakeMeshCavityAO(combineSafe(darkParts), 0.24) : place(bevelBoxMesh(0.004, 0.004, 0.004, 0.001), [0, 0.25, 0]),
    gold: bakeMeshCavityAO(combineSafe(goldParts), 0.24)
  };
}

/**
 * Builds the C^1 analytic-normal sculpted footballer head + sternocleidomastoid neck + ears + brow/nose/jaw/lips,
 * detail-3 spherical eyes (`smoothSphereDetail3(..., 3)`), and 5 distinct footballer hairstyles (`head` at +0.50 above chest, `+Z` forward).
 */
function buildFootballerHeadParts(hairStyle: number, hasHeadband: boolean): {
  skin: RawMesh;
  hair: RawMesh;
  eyes: RawMesh;
  sclera: RawMesh;
  trim: RawMesh;
} {
  // Shared memoized C^1 analytic-normal head + neck + facial planes (`sculptOrganicSdfMesh`, `taubinIterations: 7, projectToIso: 0.94`)
  const bakedHeadSkin = memo("fc-ath-v3-head-skin", () => {
    const unifiedHeadAndNeck = sculptOrganicSdfMesh({
      boundsMin: [-0.125, -0.055, -0.135],
      boundsMax: [0.125, 0.325, 0.145],
      resolution: [20, 24, 22],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const ax = Math.abs(x);
        const cranium = fcSdEllipsoid(x, y, z, 0, 0.205, -0.004, 0.094, 0.104, 0.104);
        const jaw = fcSdEllipsoid(x, y, z, 0, 0.152, 0.020, 0.072, 0.068, 0.078);
        const chin = fcSdEllipsoid(x, y, z, 0, 0.114, 0.066, 0.032, 0.025, 0.032);
        const cheek = fcSdEllipsoid(ax, y, z, 0.050, 0.180, 0.054, 0.036, 0.032, 0.038);
        const brow = fcSdTaperedCapsule(ax, y, z, 0, 0.216, 0.088, 0.054, 0.212, 0.068, 0.017, 0.014);
        const nose = fcSdTaperedCapsule(x, y, z, 0, 0.208, 0.088, 0, 0.172, 0.110, 0.011, 0.014);
        const muzzle = fcSdEllipsoid(x, y, z, 0, 0.148, 0.082, 0.028, 0.016, 0.022);
        const ear = fcSdEllipsoid(ax, y, z, 0.092, 0.188, -0.006, 0.014, 0.025, 0.018);
        const neck = fcSdTaperedCapsule(x, y, z, 0, -0.034, -0.008, 0, 0.135, 0.002, 0.059, 0.052);
        const eyeSocket = fcSdEllipsoid(ax, y, z, 0.034, 0.200, 0.092, 0.022, 0.013, 0.016);
        let d = fcSmin(cranium, jaw, 0.034);
        d = fcSmin(d, chin, 0.024);
        d = fcSmin(d, cheek, 0.026);
        d = fcSmin(d, brow, 0.018);
        d = fcSmin(d, nose, 0.013);
        d = fcSmin(d, muzzle, 0.015);
        d = fcSmin(d, ear, 0.011);
        d = fcSmin(d, neck, 0.028);
        d = fcSmax(d, -eyeSocket, 0.009);
        return d;
      }
    });
    return bakeMeshCavityAO(shadeNeutralForm(unifiedHeadAndNeck, -0.03, 0.30, 0.04, 0.06), 0.22);
  });

  // Crisp expressive detail-3 analytic-normal iris/pupils (`smoothSphereDetail3(..., 3)`) + smooth sclera whites
  const [bakedEyes, rawSclera] = memo("fc-ath-v3-head-eyes", () => {
    const scleraL = place(smoothSphereDetail3(0.013, 2), [0.034, 0.200, 0.089], [0, 0.14, 0], [1.05, 0.68, 0.62]);
    const scleraR = place(smoothSphereDetail3(0.013, 2), [-0.034, 0.200, 0.089], [0, -0.14, 0], [1.05, 0.68, 0.62]);
    const irisL = place(smoothSphereDetail3(0.0072, 3), [0.033, 0.200, 0.095], [0, 0.12, 0], [0.95, 0.92, 0.58]);
    const irisR = place(smoothSphereDetail3(0.0072, 3), [-0.033, 0.200, 0.095], [0, -0.12, 0], [0.95, 0.92, 0.58]);
    return [combineSafe([irisL, irisR]), combineSafe([scleraL, scleraR])] as const;
  });
  const browL = fcSmoothFair(
    sculptCurvedHairLockMesh({
      root: [0.016, 0.217, 0.098],
      mid: [0.035, 0.221, 0.097],
      tip: [0.052, 0.216, 0.091],
      width: 0.008,
      thickness: 0.005,
      segments: 8,
      radialSegments: 8
    }),
    3
  );
  const browR = fcSmoothFair(
    sculptCurvedHairLockMesh({
      root: [-0.016, 0.217, 0.098],
      mid: [-0.035, 0.221, 0.097],
      tip: [-0.052, 0.216, 0.091],
      width: 0.008,
      thickness: 0.005,
      segments: 8,
      radialSegments: 8
    }),
    3
  );

  // 5 distinct sculpted footballer hairstyles (`flatShaded = false` on hairCrown + smooth curved locks)
  const hairCrown = fcSmoothFair(
    subdivideSmoothMesh(
      loftSectionsMesh(
        [
          contouredRing(0, 0.175, -0.022, 0.092, 0.098, 20, -0.012, 0.006),
          contouredRing(0, 0.222, -0.010, 0.098, 0.108, 20, 0.002, 0.008),
          contouredRing(0, 0.268, -0.004, 0.095, 0.108, 20, 0.006, 0.006),
          contouredRing(0, 0.304, 0.004, 0.072, 0.086, 20, 0.008, 0.004),
          contouredRing(0, 0.324, 0.006, 0.032, 0.042, 20)
        ],
        true,
        false
      ),
      1,
      0.52
    ),
    4
  );
  const hairExtras: RawMesh[] = [hairCrown, browL, browR];
  if (hairStyle === 0) {
    // Crisp Caesar skin-fade textured forward fringe locks (5 locks)
    for (let i = -2; i <= 2; i += 1) {
      const fx = i * 0.022;
      hairExtras.push(
        fcSmoothFair(
          sculptCurvedHairLockMesh({
            root: [fx * 0.85, 0.306, -0.008],
            mid: [fx * 0.94, 0.300, 0.046],
            tip: [fx, 0.278, 0.090 - Math.abs(i) * 0.006],
            width: 0.026,
            thickness: 0.014,
            segments: 9,
            radialSegments: 8
          }),
          3
        )
      );
    }
  } else if (hairStyle === 1) {
    // High-volume undercut swept quiff wave locks (6 locks)
    for (let i = 0; i < 6; i += 1) {
      const t = i / 5 - 0.5;
      const sx = t * 0.084;
      hairExtras.push(
        fcSmoothFair(
          sculptCurvedHairLockMesh({
            root: [sx - 0.014, 0.292, -0.024],
            mid: [sx + 0.006, 0.332 - Math.abs(t) * 0.018, 0.036],
            tip: [sx + 0.024, 0.312 - Math.abs(t) * 0.014, 0.098],
            width: 0.028,
            thickness: 0.016,
            segments: 9,
            radialSegments: 8
          }),
          3
        )
      );
    }
  } else if (hairStyle === 2) {
    // Voluminous coiled curls / short dreadlock crown (9 locks)
    for (let i = 0; i < 9; i += 1) {
      const ang = (i / 9) * Math.PI * 2;
      const rad = i < 6 ? 0.056 : 0.024;
      const cx = Math.cos(ang) * rad;
      const cz = Math.sin(ang) * rad;
      hairExtras.push(
        fcSmoothFair(
          sculptCurvedHairLockMesh({
            root: [cx * 0.78, 0.286, cz * 0.78],
            mid: [cx * 1.12, 0.326, cz * 1.12],
            tip: [cx * 1.30, 0.304, cz * 1.30],
            width: 0.030,
            thickness: 0.026,
            segments: 9,
            radialSegments: 8
          }),
          3
        )
      );
    }
  } else if (hairStyle === 3) {
    // Swept mid-length headband flow locks tucked behind ears (7 locks)
    for (let i = 0; i < 7; i += 1) {
      const ang = Math.PI * (0.62 + (i / 6) * 0.76);
      const sx = Math.sin(ang) * 0.090;
      const sz = Math.cos(ang) * 0.094;
      hairExtras.push(
        fcSmoothFair(
          sculptCurvedHairLockMesh({
            root: [sx * 0.92, 0.236, sz * 0.90],
            mid: [sx * 1.05, 0.190, sz * 1.04 - 0.012],
            tip: [sx * 0.98, 0.138, sz * 1.08 - 0.022],
            width: 0.030,
            thickness: 0.016,
            segments: 9,
            radialSegments: 8
          }),
          3
        )
      );
    }
  } else {
    // Dynamic arched multi-lock athletic ponytail / top-knot flow (tie + 4 cascading locks)
    hairExtras.push(
      fcSmoothFair(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0.258, -0.080], rx: 0.026, rz: 0.024 },
            { pos: [0, 0.252, -0.098], rx: 0.024, rz: 0.022 }
          ],
          { ringPoints: 14, capEnds: true }
        ),
        3
      )
    );
    for (let i = 0; i < 4; i += 1) {
      const ang = (i / 4) * Math.PI * 2 + 0.4;
      const ox = Math.cos(ang) * 0.014;
      const oy = Math.sin(ang) * 0.010;
      hairExtras.push(
        fcSmoothFair(
          sculptCurvedHairLockMesh({
            root: [ox * 0.5, 0.254 + oy * 0.4, -0.092],
            mid: [ox * 1.4, 0.212 + oy * 0.7, -0.152],
            tip: [ox * 1.3, 0.132, -0.178],
            width: 0.024,
            thickness: 0.018,
            segments: 10,
            radialSegments: 8
          }),
          3
        )
      );
    }
  }

  const showBand = hasHeadband || hairStyle === 3;
  const band = showBand
    ? fcSmoothFair(
        subdivideSmoothMesh(
          loftSectionsMesh(
            [
              contouredRing(0, 0.228, -0.002, 0.101, 0.109, 20, 0.004, 0.004),
              contouredRing(0, 0.250, -0.002, 0.100, 0.108, 20, 0.004, 0.004)
            ],
            false,
            false
          ),
          1,
          0.38
        ),
        3
      )
    : place(bevelBoxMesh(0.004, 0.004, 0.004, 0.001), [0, 0.18, 0]);

  return {
    skin: bakedHeadSkin,
    hair: bakeMeshCavityAO(shadeNeutralForm(combineSafe(hairExtras), 0.14, 0.34, 0.05, 0.08), 0.24),
    eyes: bakedEyes,
    sclera: showBand ? combineSafe([rawSclera, band]) : rawSclera,
    trim: band
  };
}

/**
 * Upper arm: tailored flared jersey sleeve + rib-knit cuff + `sculptAnatomicalLimbMesh` deltoid/bicep/tricep (`arm-l`/`arm-r`, length 0.27 m).
 * ZERO sphere shoulder or elbow balls: capped deltoid sleeve tucks cleanly inside the chest shoulder yoke and bicep condyle overlaps forearm!
 */
function buildFootballerUpperArmParts(isKeeper: boolean, isCaptainLeft: boolean): {
  jersey: RawMesh;
  trim: RawMesh;
  skin: RawMesh;
} {
  const sleeveBottom = isKeeper ? -0.258 : -0.148;
  // One SDF-sculpted sleeve: tapered capsule + blended deltoid cap + soft hem folds (no raw icosphere shoulder ball)
  const sleeve = isKeeper
    ? fcSculptLimbSdf({
        stations: [
          { p: [0, sleeveBottom - 0.01, 0], r: 0.050 },
          { p: [0, -0.215, 0.001], r: 0.053 },
          { p: [0, -0.125, 0.003], r: 0.059 },
          { p: [0, -0.015, 0.002], r: 0.064 }
        ],
        blobs: [{ c: [0, 0.012, 0.001], r: [0.061, 0.064, 0.063], k: 0.03 }],
        k: 0.024,
        clipBelowY: sleeveBottom,
        folds: { count: 4, amp: 0.006, yLow: sleeveBottom, yHigh: sleeveBottom + 0.07 }
      })
    : fcSculptLimbSdf({
        stations: [
          { p: [0, sleeveBottom - 0.01, 0.001], r: 0.059 },
          { p: [0, -0.082, 0.003], r: 0.062 },
          { p: [0, -0.012, 0.002], r: 0.064 }
        ],
        blobs: [{ c: [0, 0.012, 0.001], r: [0.060, 0.064, 0.062], k: 0.03 }],
        k: 0.024,
        clipBelowY: sleeveBottom,
        folds: { count: 4, amp: 0.006, yLow: sleeveBottom, yHigh: sleeveBottom + 0.06 }
      });

  const cuff = fcSmoothFair(
    loftSectionsMesh(
      [
        contouredRing(0, sleeveBottom - 0.016, 0.001, 0.059, 0.061, 20),
        contouredRing(0, sleeveBottom + 0.006, 0.001, 0.060, 0.062, 20)
      ],
      false,
      false
    ),
    3
  );
  const trimParts: RawMesh[] = [cuff];
  if (isKeeper) {
    trimParts.push(
      fcSmoothFair(
        subdivideSmoothMesh(
          place(bevelBoxMesh(0.056, 0.072, 0.036, 0.010), [0, -0.235, -0.034]),
          1,
          0.45
        ),
        3
      )
    );
  }
  if (isCaptainLeft) {
    trimParts.push(
      fcSmoothFair(
        loftSectionsMesh(
          [
            contouredRing(0, -0.108, 0.002, 0.063, 0.065, 20),
            contouredRing(0, -0.066, 0.002, 0.065, 0.067, 20)
          ],
          false,
          false
        ),
        3
      )
    );
  }

  // One SDF-sculpted upper arm: bicep belly + tricep + elbow condyle blended into the shaft (no sphere joint ball)
  const bicepSkin = isKeeper
    ? fcSculptLimbSdf({
        stations: [
          { p: [0, -0.225, 0], r: 0.045 },
          { p: [0, -0.262, 0.001], r: 0.044 },
          { p: [0, -0.276, 0], r: 0.042 }
        ],
        blobs: [{ c: [0, -0.270, 0], r: [0.041, 0.040, 0.043], k: 0.014 }],
        k: 0.018
      })
    : fcSculptLimbSdf({
        stations: [
          { p: [0, -0.105, 0.001], r: 0.050 },
          { p: [0, -0.185, 0.006], r: 0.0495 },
          { p: [0, -0.242, 0.003], r: 0.044 },
          { p: [0, -0.272, 0], r: 0.042 }
        ],
        blobs: [
          { c: [0, -0.175, 0.014], r: [0.038, 0.052, 0.036], k: 0.018 },
          { c: [0, -0.160, -0.012], r: [0.040, 0.058, 0.034], k: 0.018 },
          { c: [0, -0.270, 0], r: [0.041, 0.039, 0.043], k: 0.014 }
        ],
        k: 0.02
      });

  return {
    jersey: bakeMeshCavityAO(
      shadeNeutralForm(isKeeper ? combineSafe([sleeve, ...trimParts]) : sleeve, sleeveBottom, 0.05, 0.04, 0.07),
      0.24
    ),
    trim: bakeMeshCavityAO(combineSafe(trimParts), 0.24),
    skin: bakeMeshCavityAO(shadeNeutralForm(bicepSkin, -0.29, -0.11, 0.03, 0.06), 0.24)
  };
}

/**
 * Forearm + athletic wrist tape + sculpted anatomical hand or C^1 pro goalkeeper latex glove (`forearm-l`/`forearm-r`, length 0.25 m).
 */
function buildFootballerForearmParts(sideSign: 1 | -1, isKeeper: boolean): {
  skinOrSleeve: RawMesh;
  wristTape: RawMesh;
  gloveOrHand: RawMesh;
} {
  // One SDF-sculpted forearm: elbow condyle -> brachioradialis belly -> wrist (outfield hands blend the palm in too)
  const forearm = memo(`fc-ath-v4-forearm:${isKeeper ? 1 : 0}`, () =>
    fcSculptLimbSdf({
      stations: [
        { p: [0, 0.018, 0], r: 0.041 },
        { p: [0, -0.058, 0.005], r: 0.045 },
        { p: [0, -0.138, 0.002], r: 0.038 },
        { p: [0, -0.212, 0], r: 0.031 }
      ],
      blobs: [
        { c: [0, 0.002, 0], r: [0.041, 0.042, 0.043], k: 0.014 },
        ...(isKeeper ? [] : [{ c: [0, -0.248, 0.006] as V3, r: [0.0250, 0.0320, 0.0150] as V3, k: 0.014 }])
      ],
      k: 0.022
    })
  );
  const tape = fcSmoothFair(
    loftSectionsMesh(
      [
        contouredRing(0, -0.226, 0, 0.035, 0.037, 18),
        contouredRing(0, -0.186, 0, 0.037, 0.039, 18)
      ],
      true,
      false
    ),
    3
  );
  if (isKeeper) {
    // Pro goalkeeper latex glove: shared memoized C^1 analytic-normal cushioned backhand & cuff + 4 smooth gusseted fingers + thumb
    const gloveShell = memo("fc-ath-v3-gk-glove-shell", () =>
      sculptOrganicSdfMesh({
        boundsMin: [-0.055, -0.305, -0.035],
        boundsMax: [0.055, -0.175, 0.048],
        resolution: [20, 20, 20],
        taubinIterations: 7,
        projectToIso: 0.94,
        evaluate: (x, y, z) => {
          const cuff = fcSdTaperedCapsule(x, y, z, 0, -0.184, 0.001, 0, -0.232, 0.003, 0.041, 0.040);
          const palm = fcSdEllipsoid(x, y, z, 0, -0.256, 0.008, 0.036, 0.040, 0.022);
          const rib1 = fcSdTaperedCapsule(x, y, z, -0.026, -0.244, -0.010, 0.026, -0.244, -0.010, 0.008, 0.008);
          const rib2 = fcSdTaperedCapsule(x, y, z, -0.028, -0.264, -0.010, 0.028, -0.264, -0.010, 0.008, 0.008);
          return fcSmin(fcSmin(cuff, palm, 0.016), fcSmin(rib1, rib2, 0.010), 0.010);
        }
      })
    );
    const fingers: RawMesh[] = [gloveShell];
    for (let f = 0; f < 4; f += 1) {
      const fx = (f - 1.5) * 0.0155;
      const flen = f === 1 || f === 2 ? 0.048 : 0.041;
      fingers.push(
        fcSmoothFair(
          sculptAnatomicalLimbMesh(
            [
              { pos: [fx, -0.282, 0.008], rx: 0.0092, rz: 0.0098 },
              { pos: [fx, -0.282 - flen * 0.55, 0.012], rx: 0.0086, rz: 0.0092 },
              { pos: [fx, -0.282 - flen, 0.016], rx: 0.0076, rz: 0.0082 }
            ],
            { ringPoints: 12, capEnds: true }
          ),
          3
        )
      );
    }
    const gloveThumb = fcSmoothFair(
      sculptAnatomicalLimbMesh(
        [
          { pos: [-sideSign * 0.030, -0.242, 0.016], rx: 0.011, rz: 0.011 },
          { pos: [-sideSign * 0.045, -0.266, 0.028], rx: 0.0098, rz: 0.0098 },
          { pos: [-sideSign * 0.050, -0.286, 0.036], rx: 0.0082, rz: 0.0082 }
        ],
        { ringPoints: 12, capEnds: true }
      ),
      3
    );
    fingers.push(gloveThumb);
    return {
      skinOrSleeve: bakeMeshCavityAO(shadeNeutralForm(forearm, -0.22, 0.02, 0.04, 0.07), 0.24),
      wristTape: bakeMeshCavityAO(tape, 0.24),
      gloveOrHand: bakeMeshCavityAO(shadeNeutralForm(combineSafe(fingers), -0.34, -0.18, 0.04, 0.07), 0.22)
    };
  }

  // Sculpted outfielder anatomical hand (smooth metacarpal palm + 4 curled fingers + opposable thumb)
  const handParts: RawMesh[] = [];
  for (let f = 0; f < 4; f += 1) {
    const fx = (f - 1.5) * 0.0108;
    const flen = f === 1 || f === 2 ? 0.034 : 0.029;
    handParts.push(
      fcSmoothFair(
        sculptAnatomicalLimbMesh(
          [
            { pos: [fx, -0.274, 0.007], rx: 0.0062, rz: 0.0065 },
            { pos: [fx, -0.274 - flen * 0.55, 0.012], rx: 0.0056, rz: 0.0058 },
            { pos: [fx, -0.274 - flen, 0.018], rx: 0.0048, rz: 0.0050 }
          ],
          { ringPoints: 10, capEnds: true }
        ),
        3
      )
    );
  }
  handParts.push(
    fcSmoothFair(
      sculptAnatomicalLimbMesh(
        [
          { pos: [-sideSign * 0.022, -0.236, 0.014], rx: 0.0078, rz: 0.0078 },
          { pos: [-sideSign * 0.033, -0.258, 0.024], rx: 0.0068, rz: 0.0068 },
          { pos: [-sideSign * 0.036, -0.274, 0.030], rx: 0.0056, rz: 0.0056 }
        ],
        { ringPoints: 10, capEnds: true }
      ),
      3
    )
  );
  const handCombined = combineSafe(handParts);
  return {
    skinOrSleeve: bakeMeshCavityAO(shadeNeutralForm(combineSafe([forearm, handCombined]), -0.31, 0.02, 0.04, 0.06), 0.24),
    wristTape: bakeMeshCavityAO(tape, 0.24),
    gloveOrHand: bakeMeshCavityAO(handCombined, 0.24)
  };
}

/**
 * Upper leg: flared athletic football shorts with radial quad clearance + side racing stripe + `sculptAnatomicalLimbMesh`
 * quadriceps/hamstrings & sculpted patella/condyle knee contour (`leg`, length 0.43 m — ZERO sphere knee balls!).
 * Every triangle edge on `shorts` stays <= 0.055 m (well under skin-repair.test.ts 0.22 m guard).
 */
function buildFootballerUpperLegParts(sideSign: 1 | -1, power: boolean): {
  shorts: RawMesh;
  trim: RawMesh;
  skin: RawMesh;
} {
  const s = power ? 1.07 : 1.0;
  // Flared draped athletic shorts cuff (`ringPoints: 20` + subdivided + Taubin faired; edges <= 0.05 m)
  const shortsLeg = fcSmoothFair(
    subdivideSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.214, rx: 0.099 * s, rz: 0.103 * s, z: 0.002, folds: 5, foldAmp: 0.015, superellipseN: 2.15 },
          { y: -0.154, rx: 0.097 * s, rz: 0.101 * s, z: 0.001, folds: 5, foldAmp: 0.012, superellipseN: 2.16 },
          { y: -0.090, rx: 0.095 * s, rz: 0.099 * s, z: 0, superellipseN: 2.18 },
          { y: -0.026, rx: 0.093 * s, rz: 0.097 * s, z: -0.001, superellipseN: 2.18 },
          { y: 0.038, rx: 0.092 * s, rz: 0.096 * s, z: -0.002, superellipseN: 2.15 }
        ],
        { ringPoints: 20, capEnds: true, smoothPasses: 4 }
      ),
      1,
      0.44
    ),
    4
  );
  const hem = fcSmoothFair(
    loftSectionsMesh(
      [
        contouredRing(0, -0.222, 0.002, 0.100 * s, 0.104 * s, 20, 0.006, 0.004),
        contouredRing(0, -0.202, 0.002, 0.101 * s, 0.105 * s, 20, 0.006, 0.004)
      ],
      false,
      false
    ),
    3
  );
  // Multi-span side racing stripe rendered in contrast `trimMat`
  const sideStripe = tube(
    [
      [sideSign * 0.094 * s, 0.018, 0],
      [sideSign * 0.096 * s, -0.058, 0],
      [sideSign * 0.098 * s, -0.136, 0],
      [sideSign * 0.100 * s, -0.214, 0]
    ],
    0.0095,
    7,
    false
  );
  // One SDF-sculpted thigh: quadriceps/hamstring bellies + patella + femoral condyle knee (no sphere knee ball)
  const quad = fcSculptLimbSdf({
    stations: [
      { p: [0, -0.150, 0.001], r: 0.078 * s },
      { p: [0, -0.245, 0.007], r: 0.078 * s },
      { p: [0, -0.335, 0.007], r: 0.0675 * s },
      { p: [0, -0.405, 0.005], r: 0.056 * s },
      { p: [0, -0.434, 0.002], r: 0.0515 * s }
    ],
    blobs: [
      { c: [0, -0.430, 0.002], r: [0.049 * s, 0.048 * s, 0.0525 * s], k: 0.016 },
      { c: [0, -0.418, 0.040 * s], r: [0.024, 0.030, 0.016], k: 0.014 },
      { c: [sideSign * 0.022 * s, -0.255, 0.030 * s], r: [0.046 * s, 0.085, 0.040 * s], k: 0.024 },
      { c: [0, -0.255, -0.030 * s], r: [0.054 * s, 0.090, 0.040 * s], k: 0.024 }
    ],
    k: 0.024,
    voxel: 0.0150
  });
  return {
    shorts: bakeMeshCavityAO(shadeNeutralForm(shortsLeg, -0.22, 0.04, 0.04, 0.08), 0.24),
    trim: bakeMeshCavityAO(combineSafe([hem, sideStripe]), 0.24),
    skin: bakeMeshCavityAO(shadeNeutralForm(quad, -0.45, -0.15, 0.03, 0.06), 0.24)
  };
}

/**
 * Lower leg: sculpted patella-to-gastrocnemius calf sweep + high turnover team match sock (`flatShaded = false`)
 * over contoured shin-guard relief + ankle tape (`calf`, length 0.41 m).
 */
function buildFootballerLowerLegParts(power: boolean): {
  skin: RawMesh;
  sock: RawMesh;
  trim: RawMesh;
} {
  const s = power ? 1.05 : 1.0;
  // One SDF-sculpted tibial plateau + upper gastrocnemius, condyle blended in (overlaps the thigh knee across y = 0)
  const upperCalf = fcSculptLimbSdf({
    stations: [
      { p: [0, 0.018, 0.003], r: 0.0505 * s },
      { p: [0, -0.035, -0.005], r: 0.054 * s },
      { p: [0, -0.095, -0.012], r: 0.0595 * s },
      { p: [0, -0.152, -0.007], r: 0.056 * s }
    ],
    blobs: [{ c: [0, 0.002, 0.001], r: [0.048 * s, 0.050 * s, 0.0515 * s], k: 0.016 }],
    k: 0.022
  });

  // High folded turnover sock cuff (`flatShaded = false`) + contrast hoop band
  const sockTurnover = fcSmoothFair(
    subdivideSmoothMesh(
      loftSectionsMesh(
        [
          contouredRing(0, -0.174, -0.003, 0.059 * s, 0.064 * s, 20, 0.003, 0.005),
          contouredRing(0, -0.146, -0.003, 0.061 * s, 0.066 * s, 20, 0.003, 0.005),
          contouredRing(0, -0.120, -0.003, 0.059 * s, 0.063 * s, 20, 0.002, 0.004)
        ],
        true,
        false
      ),
      1,
      0.42
    ),
    4
  );
  const cuffStripe = fcSmoothFair(
    loftSectionsMesh(
      [
        contouredRing(0, -0.158, -0.003, 0.062 * s, 0.067 * s, 20, 0.003, 0.005),
        contouredRing(0, -0.136, -0.003, 0.062 * s, 0.067 * s, 20, 0.003, 0.005)
      ],
      false,
      false
    ),
    3
  );

  // One SDF-sculpted sock shaft: shin-guard relief + gastrocnemius taper + ankle malleoli (no sphere ankle ball)
  const sockShaft = fcSculptLimbSdf({
    stations: [
      { p: [0, -0.145, -0.003], r: 0.058 * s },
      { p: [0, -0.225, 0.008], r: 0.0565 * s },
      { p: [0, -0.305, 0.006], r: 0.0485 * s },
      { p: [0, -0.365, 0.001], r: 0.042 * s },
      { p: [0, -0.414, 0], r: 0.040 * s }
    ],
    blobs: [
      { c: [0, -0.250, 0.030 * s], r: [0.040 * s, 0.075, 0.030 * s], k: 0.016 },
      { c: [0, -0.410, 0], r: [0.038 * s, 0.0365 * s, 0.040 * s], k: 0.014 },
      { c: [0.026 * s, -0.404, 0], r: [0.016, 0.016, 0.016], k: 0.012 },
      { c: [-0.026 * s, -0.398, 0], r: [0.016, 0.016, 0.016], k: 0.012 }
    ],
    k: 0.022
  });

  const ankleTape = fcSmoothFair(
    loftSectionsMesh(
      [
        contouredRing(0, -0.398, 0, 0.041 * s, 0.045 * s, 18),
        contouredRing(0, -0.354, 0, 0.043 * s, 0.047 * s, 18)
      ],
      false,
      false
    ),
    3
  );

  return {
    skin: bakeMeshCavityAO(shadeNeutralForm(upperCalf, -0.16, 0.02, 0.03, 0.06), 0.24),
    sock: bakeMeshCavityAO(shadeNeutralForm(combineSafe([sockShaft, sockTurnover]), -0.42, -0.12, 0.04, 0.08), 0.24),
    trim: bakeMeshCavityAO(combineSafe([cuffStripe, ankleTape]), 0.24)
  };
}

/**
 * Sleek two-tone molded pro football boot: knit sock collar, anatomical speed-boot last (`flatShaded = false`),
 * external heel counter, dynamic lateral speed chevrons, torsion soleplate & 8 conical FG studs grounded at exact `y = -0.100 m`.
 */
function buildFootballerBootParts(): {
  upper: RawMesh;
  accent: RawMesh;
  soleAndStuds: RawMesh;
} {
  const ankleCollar = fcSmoothFair(
    subdivideSmoothMesh(
      loftSectionsMesh(
        [
          contouredRing(0, -0.052, -0.008, 0.044, 0.055, 18),
          contouredRing(0, -0.018, -0.005, 0.042, 0.050, 18),
          contouredRing(0, 0.012, -0.003, 0.039, 0.045, 18)
        ],
        true,
        false
      ),
      1,
      0.42
    ),
    3
  );

  // Smooth sculpted aerodynamic speed-boot last along +Z (`flatShaded = false`)
  const bootUpper = fcSmoothFair(
    subdivideSmoothMesh(
      loftSectionsMesh(
        [
          [[-0.033, -0.083, -0.090], [0.033, -0.083, -0.090], [0.035, -0.028, -0.082], [-0.035, -0.028, -0.082]],
          [[-0.043, -0.084, -0.032], [0.043, -0.084, -0.032], [0.042, -0.022, -0.024], [-0.042, -0.022, -0.024]],
          [[-0.048, -0.085, 0.038], [0.048, -0.085, 0.038], [0.044, -0.030, 0.035], [-0.044, -0.030, 0.035]],
          [[-0.047, -0.085, 0.105], [0.047, -0.085, 0.105], [0.041, -0.044, 0.102], [-0.041, -0.044, 0.102]],
          [[-0.038, -0.084, 0.158], [0.038, -0.084, 0.158], [0.032, -0.056, 0.155], [-0.032, -0.056, 0.155]],
          [[-0.021, -0.082, 0.194], [0.021, -0.082, 0.194], [0.017, -0.066, 0.190], [-0.017, -0.066, 0.190]]
        ],
        true,
        false
      ),
      1,
      0.48
    ),
    4
  );

  // Two-tone external heel counter cup, laced tongue ridge & twin lateral speed chevrons
  const heelCounter = taubinSmoothMesh(
    subdivideSmoothMesh(
      place(bevelBoxMesh(0.074, 0.048, 0.038, 0.009), [0, -0.056, -0.076]),
      1,
      0.42
    ),
    3
  );
  const tongueShield = taubinSmoothMesh(
    subdivideSmoothMesh(
      place(bevelBoxMesh(0.046, 0.014, 0.086, 0.005), [0, -0.024, 0.034], [0.24, 0, 0]),
      1,
      0.42
    ),
    3
  );
  const chevron1 = place(bevelBoxMesh(0.099, 0.014, 0.056, 0.004), [0, -0.054, 0.052], [0.20, 0, 0]);
  const chevron2 = place(bevelBoxMesh(0.097, 0.012, 0.046, 0.004), [0, -0.060, 0.004], [0.20, 0, 0]);

  // Molded torsion soleplate (`minY = -0.093`) + 8 conical FG cleats resting at exact `y = -0.100` (`minY = 0` invariant!)
  const soleplate = place(bevelBoxMesh(0.088, 0.010, 0.272, 0.004), [0, -0.088, 0.050]);
  const studProto = latheMesh([[0, 0], [0.0065, 0], [0.0085, 0.012], [0, 0.012]], 6);
  const studs: RawMesh[] = [soleplate];
  for (const [sx, sz] of [
    [-0.026, -0.068], [0.026, -0.068],
    [-0.028, -0.018], [0.028, -0.018],
    [-0.031, 0.058], [0.031, 0.058],
    [-0.023, 0.142], [0.023, 0.142]
  ] as const) {
    // Stud bottom rests cleanly at y = -0.100 (so 0.96 - 0.02 - 0.43 - 0.41 - 0.10 = 0.000!)
    studs.push(place(studProto, [sx, -0.100, sz]));
  }
  return {
    upper: bakeMeshCavityAO(shadeNeutralForm(combineSafe([ankleCollar, bootUpper]), -0.09, 0.02, 0.05, 0.08), 0.24),
    accent: bakeMeshCavityAO(combineSafe([heelCounter, tongueShield, chevron1, chevron2]), 0.24),
    soleAndStuds: bakeMeshCavityAO(combineSafe(studs), 0.24)
  };
}

/**
 * Builds a complete sculpted, multi-material, anatomically articulated footballer / goalkeeper / referee node
 * rooted at `${id}-body` (or `${id}` when `rawName` is true, e.g. `fc-referee`).
 */
export function buildArticulatedFootballerNode(
  id: string,
  spec: FootballerBuildSpec,
  opts: { readonly rawRootName?: boolean; readonly runtimeFactory?: (nodeId: string) => any } = {}
): AuraNodeBuilder<AuraGroupNode> {
  const rootName = opts.rawRootName ? id : `${id}-body`;
  const rt = opts.runtimeFactory;
  const bindRt = <T extends AuraNodeBuilder<any>>(node: T, nodeId: string): T =>
    rt ? (node.runtime(rt(nodeId)) as T) : node;

  const isKeeper = spec.isKeeper === true;
  const isReferee = spec.isReferee === true;
  const isCaptain = spec.isCaptain === true;
  const isFan = spec.isFan === true;
  const isMatchAthlete = !isReferee && !isFan;
  const power = spec.powerFrame === true;
  const canonicalH = isKeeper ? GOALKEEPER_CANONICAL_HEIGHT : FOOTBALLER_CANONICAL_HEIGHT;
  const uniformScale = spec.targetHeight / canonicalH;
  const seed = idSeed(id);
  const hairColors = ["#171412", "#2e1f16", "#4b3221", "#12151c", "#634229", "#7a5230"] as const;
  const hairColor = hairColors[seed % hairColors.length]!;
  const hairStyle = seed % 5;
  const hasHeadband = !isReferee && !isFan && (isKeeper || seed % 5 === 3 || seed % 7 === 0);
  const trimHex = spec.trim ?? (isReferee ? "#15171c" : isKeeper ? "#f4f7fb" : spec.shorts);
  const bootHex = spec.boots ?? (isReferee ? "#14161c" : isKeeper ? "#1f2530" : "#181d26");

  // Multi-material kit, skin, sock, leather boot, latex glove, sclera & crest badge materials
  // Organic skin & cloth suppress clearcoat (`clearcoat: 0`) and noisy outdoor HDRI reflections (`envMapIntensity: 0.08..0.12`).
  const jerseyMat = material.fabric({
    name: `${id}-kit`,
    color: spec.shirt,
    roughness: 0.56,
    clearcoat: 0,
    envMapIntensity: 0.10,
    sheen: 0.36,
    sheenRoughness: 0.66,
    sheenColor: "#eef4fc",
    ...(spec.fabricRim ? { rim: spec.fabricRim } : {})
  } as any);
  const shortsMat = material.fabric({
    name: `${id}-shorts`,
    color: spec.shorts,
    roughness: 0.60,
    clearcoat: 0,
    envMapIntensity: 0.10,
    sheen: 0.32,
    sheenRoughness: 0.70,
    sheenColor: "#eef4fc",
    ...(spec.fabricRim ? { rim: spec.fabricRim } : {})
  } as any);
  const socksMat = material.fabric({
    name: `${id}-socks`,
    color: spec.socks,
    roughness: 0.64,
    clearcoat: 0,
    envMapIntensity: 0.09,
    sheen: 0.28,
    sheenRoughness: 0.74,
    sheenColor: "#e4ecf6"
  } as any);
  const trimMat = material.fabric({
    name: `${id}-trim`,
    color: trimHex,
    roughness: 0.56,
    clearcoat: 0,
    envMapIntensity: 0.10,
    sheen: 0.32,
    sheenRoughness: 0.66,
    sheenColor: "#ffffff"
  } as any);
  const skinMat = material.physical({
    name: `${id}-skin`,
    color: spec.skin,
    roughness: 0.56,
    metalness: 0,
    clearcoat: 0,
    envMapIntensity: 0.10
  });
  const hairMat = material.matteClay({
    name: `${id}-hair`,
    color: hairColor,
    roughness: 0.64,
    clearcoat: 0,
    envMapIntensity: 0.08
  } as any);
  const eyeMat = material.lacquer({
    name: `${id}-eyes`,
    color: "#151820",
    roughness: 0.18,
    clearcoat: 0.65,
    envMapIntensity: 0.28
  });
  const scleraMat = material.ceramic({
    name: `${id}-sclera`,
    color: "#f6f8fc",
    roughness: 0.34,
    clearcoat: 0,
    envMapIntensity: 0.10
  } as any);
  const bootUpperMat = material.lacquer({
    name: `${id}-boot`,
    color: bootHex,
    roughness: 0.36,
    clearcoat: 0.24,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.28
  });
  const studMat = material.studioMetal({
    name: `${id}-studs`,
    color: "#38414e",
    roughness: 0.36,
    metalness: 0.72,
    envMapIntensity: 0.32
  });
  const gloveMat = material.physical({
    name: `${id}-glove`,
    color: "#f3f7fc",
    roughness: 0.52,
    metalness: 0,
    clearcoat: 0,
    envMapIntensity: 0.12
  });
  const badgeGoldMat = material.brushedMetal({
    name: `${id}-badge`,
    color: "#e6c35c",
    roughness: 0.32,
    metalness: 0.82,
    envMapIntensity: 0.34
  });

  // Memoized raw part meshes
  const pelvisParts = memo(`fc-ath-v2-pelvis:${power ? 1 : 0}`, () => buildFootballerPelvisParts(power));
  const chestParts = memo(
    `fc-ath-v2-chest:${power ? 1 : 0}:${isKeeper ? 1 : 0}:${isReferee ? 1 : 0}:${isCaptain ? 1 : 0}`,
    () => buildFootballerChestParts({ power, isKeeper, isReferee, isCaptain })
  );
  const headParts = memo(`fc-ath-v2-head:${hairStyle}:${hasHeadband ? 1 : 0}`, () =>
    buildFootballerHeadParts(hairStyle, hasHeadband)
  );
  const uarmL = memo(`fc-ath-v2-uarm:L:${isKeeper ? 1 : 0}:${isCaptain ? 1 : 0}`, () =>
    buildFootballerUpperArmParts(isKeeper, isCaptain)
  );
  const uarmR = memo(`fc-ath-v2-uarm:R:${isKeeper ? 1 : 0}`, () =>
    buildFootballerUpperArmParts(isKeeper, false)
  );
  const farmL = memo(`fc-ath-v2-farm:L:${isKeeper ? 1 : 0}`, () => buildFootballerForearmParts(1, isKeeper));
  const farmR = memo(`fc-ath-v2-farm:R:${isKeeper ? 1 : 0}`, () => buildFootballerForearmParts(-1, isKeeper));
  const ulegL = memo(`fc-ath-v2-uleg:L:${power ? 1 : 0}`, () => buildFootballerUpperLegParts(1, power));
  const ulegR = memo(`fc-ath-v2-uleg:R:${power ? 1 : 0}`, () => buildFootballerUpperLegParts(-1, power));
  const calfGeom = memo(`fc-ath-v2-calf:${power ? 1 : 0}`, () => buildFootballerLowerLegParts(power));
  const bootGeom = memo("fc-ath-v2-boot", () => buildFootballerBootParts());

  const shoulderX = power ? 0.232 : 0.220;
  const hipX = power ? 0.108 : 0.102;
  const coreShadow = isMatchAthlete;
  const roleTag = isFan ? "fan" : isReferee ? "ref" : "ath";
  const jointOpt = (key: string, castShadow: boolean) => ({
    castShadow,
    receiveShadow: true,
    coalesceColors: false,
    geometryCacheKey: `${key}:v4:${roleTag}`
  });

  const fanSkinMat = isFan
    ? material.matteClay({ color: spec.skin, roughness: 0.58, clearcoat: 0, envMapIntensity: 0.08 } as any)
    : skinMat;

  const headNode = bindRt(
    group(
      `${id}-head`,
      [
        assembleSlots(
          `${id}-head-mesh`,
          isFan
            ? [
                { mesh: headParts.skin, material: fanSkinMat },
                { mesh: combineSafe([headParts.hair, headParts.eyes]), material: hairMat },
                { mesh: headParts.sclera, material: scleraMat }
              ]
            : [
                { mesh: headParts.skin, material: skinMat },
                { mesh: headParts.hair, material: hairMat },
                { mesh: headParts.eyes, material: eyeMat },
                { mesh: headParts.sclera, material: scleraMat }
              ],
          jointOpt(`fc-gspec-head:${hairStyle}:${hasHeadband ? 1 : 0}`, false)
        )
      ],
      { position: [0, 0.50, 0] }
    ),
    `${id}-head`
  );

  const forearmLNode = bindRt(
    group(
      `${id}-forearm-l`,
      [
        assembleSlots(
          `${id}-forearm-l-mesh`,
          isKeeper
            ? [
                { mesh: farmL.skinOrSleeve, material: jerseyMat },
                { mesh: farmL.wristTape, material: trimMat },
                { mesh: farmL.gloveOrHand, material: gloveMat }
              ]
            : isFan
              ? [{ mesh: farmL.skinOrSleeve, material: fanSkinMat }]
              : [
                  { mesh: farmL.skinOrSleeve, material: skinMat },
                  { mesh: farmL.wristTape, material: trimMat }
                ],
          jointOpt(`fc-gspec-farm:L:${isKeeper ? 1 : 0}`, false)
        )
      ],
      { position: [0, -0.27, 0] }
    ),
    `${id}-forearm-l`
  );

  const forearmRNode = bindRt(
    group(
      `${id}-forearm-r`,
      [
        assembleSlots(
          `${id}-forearm-r-mesh`,
          isKeeper
            ? [
                { mesh: farmR.skinOrSleeve, material: jerseyMat },
                { mesh: farmR.wristTape, material: trimMat },
                { mesh: farmR.gloveOrHand, material: gloveMat }
              ]
            : isFan
              ? [{ mesh: farmR.skinOrSleeve, material: fanSkinMat }]
              : [
                  { mesh: farmR.skinOrSleeve, material: skinMat },
                  { mesh: farmR.wristTape, material: trimMat }
                ],
          jointOpt(`fc-gspec-farm:R:${isKeeper ? 1 : 0}`, false)
        )
      ],
      { position: [0, -0.27, 0] }
    ),
    `${id}-forearm-r`
  );

  const armLNode = bindRt(
    group(
      `${id}-arm-l`,
      [
        assembleSlots(
          `${id}-arm-l-mesh`,
          [
            { mesh: uarmL.jersey, material: jerseyMat },
            { mesh: uarmL.trim, material: trimMat },
            { mesh: uarmL.skin, material: fanSkinMat }
          ],
          jointOpt(`fc-gspec-uarm:L:${isKeeper ? 1 : 0}:${isCaptain ? 1 : 0}`, false)
        ),
        forearmLNode
      ],
      { position: [shoulderX, 0.41, 0] }
    ),
    `${id}-arm-l`
  );

  const armRNode = bindRt(
    group(
      `${id}-arm-r`,
      [
        assembleSlots(
          `${id}-arm-r-mesh`,
          [
            { mesh: uarmR.jersey, material: jerseyMat },
            { mesh: uarmR.trim, material: trimMat },
            { mesh: uarmR.skin, material: fanSkinMat }
          ],
          jointOpt(`fc-gspec-uarm:R:${isKeeper ? 1 : 0}`, false)
        ),
        forearmRNode
      ],
      { position: [-shoulderX, 0.41, 0] }
    ),
    `${id}-arm-r`
  );

  const chestSlots: MaterialSlot[] = [
    { mesh: chestParts.jersey, material: jerseyMat },
    { mesh: chestParts.trim, material: trimMat }
  ];
  if (!isFan) {
    chestSlots.push({ mesh: chestParts.gold, material: badgeGoldMat });
  }
  if (isReferee) {
    chestSlots.push({ mesh: chestParts.dark, material: eyeMat });
  }

  const chestNode = bindRt(
    group(
      `${id}-chest`,
      [
        assembleSlots(
          `${id}-chest-mesh`,
          chestSlots,
          jointOpt(`fc-gspec-chest:${power ? 1 : 0}:${isKeeper ? 1 : 0}:${isReferee ? 1 : 0}:${isCaptain ? 1 : 0}`, coreShadow)
        ),
        headNode,
        armLNode,
        armRNode
      ],
      { position: [0, 0.08, 0] }
    ),
    `${id}-chest`
  );

  if (isFan) {
    // Pitch fans keep stationary legs behind the perimeter hoarding: memoize baked lower meshes + geometryCacheKey!
    const [fanTrousersMesh, fanBootsMesh] = memo(`fc-fan-lower-v2:${power ? 1 : 0}`, () => [
      combineSafe([
        pelvisParts.shorts,
        place(ulegL.shorts, [hipX, -0.02, 0]),
        place(ulegL.skin, [hipX, -0.02, 0]),
        place(calfGeom.skin, [hipX, -0.45, 0]),
        place(calfGeom.sock, [hipX, -0.45, 0]),
        place(ulegR.shorts, [-hipX, -0.02, 0]),
        place(ulegR.skin, [-hipX, -0.02, 0]),
        place(calfGeom.skin, [-hipX, -0.45, 0]),
        place(calfGeom.sock, [-hipX, -0.45, 0])
      ]),
      combineSafe([
        place(bootGeom.upper, [hipX, -0.86, 0]),
        place(bootGeom.soleAndStuds, [hipX, -0.86, 0]),
        place(bootGeom.upper, [-hipX, -0.86, 0]),
        place(bootGeom.soleAndStuds, [-hipX, -0.86, 0])
      ])
    ] as const);
    const fanLowerSlots: MaterialSlot[] = [
      { mesh: fanTrousersMesh, material: shortsMat },
      { mesh: fanBootsMesh, material: material.matteClay({ color: bootHex, roughness: 0.72 }) }
    ];
    const fanPelvisNode = bindRt(
      group(
        `${id}-pelvis`,
        [
          assembleSlots(`${id}-pelvis-mesh`, fanLowerSlots, jointOpt(`fc-gspec-fan-pelvis:${power ? 1 : 0}`, false)),
          chestNode
        ],
        { position: [0, 0.96, 0] }
      ),
      `${id}-pelvis`
    );
    const fanScaleNode = group(`${id}-scale`, [fanPelvisNode], { scale: [uniformScale, uniformScale, uniformScale] });
    return bindRt(group(rootName, [fanScaleNode], { position: [0, 0, 0] }), rootName);
  }

  const bootLNode = bindRt(
    group(
      `${id}-boot-l`,
      [
        assembleSlots(
          `${id}-boot-l-mesh`,
          [
            { mesh: bootGeom.upper, material: bootUpperMat },
            { mesh: bootGeom.accent, material: trimMat },
            { mesh: bootGeom.soleAndStuds, material: studMat }
          ],
          jointOpt("fc-gspec-boot", false)
        )
      ],
      { position: [0, -0.41, 0] }
    ),
    `${id}-boot-l`
  );

  const bootRNode = bindRt(
    group(
      `${id}-boot-r`,
      [
        assembleSlots(
          `${id}-boot-r-mesh`,
          [
            { mesh: bootGeom.upper, material: bootUpperMat },
            { mesh: bootGeom.accent, material: trimMat },
            { mesh: bootGeom.soleAndStuds, material: studMat }
          ],
          jointOpt("fc-gspec-boot", false)
        )
      ],
      { position: [0, -0.41, 0] }
    ),
    `${id}-boot-r`
  );

  const calfLNode = bindRt(
    group(
      `${id}-calf-l`,
      [
        assembleSlots(
          `${id}-calf-l-mesh`,
          [
            { mesh: calfGeom.skin, material: skinMat },
            { mesh: calfGeom.sock, material: socksMat },
            { mesh: calfGeom.trim, material: trimMat }
          ],
          jointOpt(`fc-gspec-calf:${power ? 1 : 0}`, false)
        ),
        bootLNode
      ],
      { position: [0, -0.43, 0] }
    ),
    `${id}-calf-l`
  );

  const calfRNode = bindRt(
    group(
      `${id}-calf-r`,
      [
        assembleSlots(
          `${id}-calf-r-mesh`,
          [
            { mesh: calfGeom.skin, material: skinMat },
            { mesh: calfGeom.sock, material: socksMat },
            { mesh: calfGeom.trim, material: trimMat }
          ],
          jointOpt(`fc-gspec-calf:${power ? 1 : 0}`, false)
        ),
        bootRNode
      ],
      { position: [0, -0.43, 0] }
    ),
    `${id}-calf-r`
  );

  const legLNode = bindRt(
    group(
      `${id}-leg-l`,
      [
        assembleSlots(
          `${id}-leg-l-mesh`,
          [
            { mesh: ulegL.shorts, material: shortsMat },
            { mesh: ulegL.trim, material: trimMat },
            { mesh: ulegL.skin, material: skinMat }
          ],
          jointOpt(`fc-gspec-uleg:L:${power ? 1 : 0}`, coreShadow)
        ),
        calfLNode
      ],
      { position: [hipX, -0.02, 0] }
    ),
    `${id}-leg-l`
  );

  const legRNode = bindRt(
    group(
      `${id}-leg-r`,
      [
        assembleSlots(
          `${id}-leg-r-mesh`,
          [
            { mesh: ulegR.shorts, material: shortsMat },
            { mesh: ulegR.trim, material: trimMat },
            { mesh: ulegR.skin, material: skinMat }
          ],
          jointOpt(`fc-gspec-uleg:R:${power ? 1 : 0}`, coreShadow)
        ),
        calfRNode
      ],
      { position: [-hipX, -0.02, 0] }
    ),
    `${id}-leg-r`
  );

  const pelvisNode = bindRt(
    group(
      `${id}-pelvis`,
      [
        assembleSlots(
          `${id}-pelvis-mesh`,
          [
            { mesh: pelvisParts.shorts, material: shortsMat },
            { mesh: pelvisParts.trim, material: trimMat }
          ],
          jointOpt(`fc-gspec-pelvis:${power ? 1 : 0}`, coreShadow)
        ),
        chestNode,
        legLNode,
        legRNode
      ],
      { position: [0, 0.96, 0] }
    ),
    `${id}-pelvis`
  );

  const scaleNode = group(`${id}-scale`, [pelvisNode], { scale: [uniformScale, uniformScale, uniformScale] });
  return bindRt(group(rootName, [scaleNode], { position: [0, 0, 0] }), rootName);
}

/* -------------------------------------------------------------------------- */
/* Stateless Biomechanical `"ZYX"` Euler Kinematics for Footballer Rig        */
/* -------------------------------------------------------------------------- */

const clampRange = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const smooth01 = (x: number): number => {
  const t = clampRange(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Computes one leg's hip, knee, and ankle X-axis angles for a gait cycle where `u in [0, 1)`:
 * - `u in [0, 0.5)`: STANCE phase — `sin(hipRx)` sweeps linearly from `-strideSin` (foot forward `+Z`)
 *   to `+strideSin` (foot back `-Z`) so the planted boot moves backward at exact constant speed
 *   `4 * L_eff * strideSin / cycleSeconds` (`STANCE_SPEED_MODEL`), eliminating foot slide!
 * - `u in [0.5, 1.0)`: SWING phase — knee flexes smoothly backward (`+kneeRx`, never `< 0`!) to clear the turf
 *   while the hip swings forward back to `-strideSin`.
 */
function sampleGaitLeg(uRaw: number, strideSin: number, swingKneePeak: number, stanceKneePeak: number): {
  hipRx: number;
  kneeRx: number;
  bootRx: number;
} {
  const u = ((uRaw % 1) + 1) % 1;
  if (u < 0.5) {
    const s = u / 0.5; // 0..1 over stance
    // Linear horizontal foot sweep from +Z (`hipRx < 0`) to -Z (`hipRx > 0`)
    const sinTheta = -strideSin * (1 - 2 * s);
    const hipRx = Math.asin(clampRange(sinTheta, -0.84, 0.84));
    const kneeRx = Math.sin(s * Math.PI) * stanceKneePeak;
    const bootRx = -(hipRx + kneeRx) * 0.65 + (s > 0.72 ? (s - 0.72) * 0.75 : 0);
    return { hipRx, kneeRx: Math.max(0, kneeRx), bootRx };
  }
  const w = (u - 0.5) / 0.5; // 0..1 over swing
  const ease = 0.5 - 0.5 * Math.cos(w * Math.PI);
  const sinTheta = strideSin * (1 - 2 * ease);
  const hipRx = Math.asin(clampRange(sinTheta, -0.84, 0.84));
  const kneeRx = Math.pow(Math.sin(w * Math.PI), 0.85) * swingKneePeak;
  const bootRx = -0.18 * Math.sin(w * Math.PI);
  return { hipRx, kneeRx: Math.max(0, kneeRx), bootRx };
}

/**
 * Pure, stateless `"ZYX"` Euler joint pose calculator for every `Aura FC 3D` animation state:
 * `Ready`, `Walk_Loop`, `Run`, `Sprint_Loop`, `KickTap`, `KickPass`, `KickShot`,
 * `Attack` (slide tackle / knee-slide celebration), and `Jump_Loop` (keeper dive / spin / leap celebration).
 */
export function computeFootballerJointPose(input: FootballerPoseInput): FootballerJointPose {
  const dur = Math.max(0.05, input.duration || 0.6);
  const u = clampRange(input.phase / dur, 0, 1);
  const cyc = ((input.phase / dur) % 1 + 1) % 1;
  const isKeeper = input.isKeeper === true;

  // 1. Goalkeeper lateral dive (`Jump_Loop` when `isKeeper` and not celebrating)
  // Applied in local `pelvis` Z-roll (`ry = 0`) under pure-yaw `rig.body` (`setRotation(0, modelY, 0)`)
  // so `"ZYX"` Euler composition never hits gimbal lock or world-Z pitch flip at `modelY = ±PI/2`!
  if (input.clip === "Jump_Loop" && isKeeper && (input.celebrateT ?? 0) <= 0.2) {
    const ext = Math.sin(clampRange(u * 1.15, 0, 1) * Math.PI * 0.78);
    const dir = input.diveDir && input.diveDir !== 0 ? Math.sign(input.diveDir) : 1;
    const facingSign = Math.cos(input.yaw ?? 0) >= 0 ? 1 : -1;
    const lateralRollZ = dir * facingSign * 0.86 * ext;
    return {
      pelvisOffsetY: 0.96 - ext * 0.32,
      pelvisOffsetZ: ext * 0.06,
      pelvis: [0.08 * ext, 0, lateralRollZ],
      chest: [0.12 * ext, dir * facingSign * 0.12 * ext, dir * facingSign * 0.16 * ext],
      head: [-0.20 * ext, dir * facingSign * 0.24 * ext, 0],
      // Both keeper gloved arms reach overhead toward the top corner!
      armL: [-2.45 * ext - 0.35, 0, 0.22],
      forearmL: [-0.28, 0, 0],
      armR: [-2.45 * ext - 0.35, 0, -0.22],
      forearmR: [-0.28, 0, 0],
      legL: [0.18 * ext, 0, 0.08],
      calfL: [0.52 * ext + 0.12, 0, 0],
      bootL: [0.22 * ext, 0, 0],
      legR: [-0.14 * ext, 0, -0.08],
      calfR: [0.38 * ext + 0.10, 0, 0],
      bootR: [0.18 * ext, 0, 0]
    };
  }

  // 2. Goal celebrations (`Jump_Loop` fist-leap / aircraft spin, or `Ready` heart celebration)
  if (input.clip === "Jump_Loop") {
    const hop = Math.abs(Math.sin(cyc * Math.PI));
    const spinMode = input.celebrateKind === 1;
    return {
      pelvisOffsetY: 0.96 + hop * (spinMode ? 0.08 : 0.24),
      pelvisOffsetZ: 0,
      pelvis: [-0.06 * hop, 0, 0],
      chest: [-0.10 * hop, 0, 0],
      head: [-0.14 * hop, 0, 0],
      armL: spinMode ? [-0.15, 0, 1.32] : [-2.55 * hop - 0.45, 0, 0.28],
      forearmL: spinMode ? [-0.18, 0, 0] : [-0.42, 0, 0],
      armR: spinMode ? [-0.15, 0, -1.32] : [-2.65 * hop - 0.55, 0, -0.24],
      forearmR: spinMode ? [-0.18, 0, 0] : [-0.36, 0, 0],
      legL: [-0.22 * hop, 0, 0.06],
      calfL: [0.58 * hop + 0.08, 0, 0],
      bootL: [0.24 * hop, 0, 0],
      legR: [-0.16 * hop, 0, -0.06],
      calfR: [0.52 * hop + 0.08, 0, 0],
      bootR: [0.24 * hop, 0, 0]
    };
  }

  // 3. Slide tackle & knee-slide celebration (`Attack`)
  if (input.clip === "Attack") {
    const lunge = Math.sin(clampRange(u * 1.25, 0, 1) * Math.PI * 0.65);
    const kneeSlide = (input.celebrateT ?? 0) > 0.2 && input.celebrateKind === 0;
    if (kneeSlide) {
      return {
        pelvisOffsetY: 0.54,
        pelvisOffsetZ: 0.14,
        pelvis: [-0.24, 0, 0],
        chest: [-0.28, 0, 0],
        head: [-0.18, 0, 0],
        armL: [-1.85, 0, 0.55],
        forearmL: [-0.55, 0, 0],
        armR: [-1.85, 0, -0.55],
        forearmR: [-0.55, 0, 0],
        legL: [0.12, 0, 0.08],
        calfL: [1.48, 0, 0],
        bootL: [0.42, 0, 0],
        legR: [0.12, 0, -0.08],
        calfR: [1.48, 0, 0],
        bootR: [0.42, 0, 0]
      };
    }
    return {
      pelvisOffsetY: 0.96 - lunge * 0.56,
      pelvisOffsetZ: lunge * 0.22,
      pelvis: [-0.58 * lunge, -0.18 * lunge, 0],
      chest: [0.22 * lunge, 0.20 * lunge, 0],
      head: [0.18 * lunge, -0.10 * lunge, 0],
      armL: [0.45 * lunge, 0, 0.48],
      forearmL: [-0.52, 0, 0],
      armR: [-0.62 * lunge, 0, -0.44],
      forearmR: [-0.65, 0, 0],
      // Left support leg tucks underneath while right cleated boot sweeps forward along the turf
      legL: [-0.32 * lunge, 0, 0.10],
      calfL: [1.42 * lunge + 0.10, 0, 0],
      bootL: [0.25 * lunge, 0, 0],
      legR: [-0.96 * lunge, 0, -0.06],
      calfR: [0.12 * (1 - lunge) + 0.04, 0, 0],
      bootR: [0.35 * lunge, 0, 0]
    };
  }

  // 4. Kick clips (`KickTap`, `KickPass`, `KickShot`)
  //    Backswing peaks at u ~ 0.34 (`hipRx > 0`, `kneeRx > 0`), whips through ball contact at `u = 0.74` (`CONTACT_FRAC = 0.45..0.74`),
  //    and follows through cleanly (`hipRx < 0`) while Left support leg stays planted on the turf!
  if (input.clip === "KickTap" || input.clip === "KickPass" || input.clip === "KickShot") {
    const intensity = input.clip === "KickTap" ? 0.62 : input.clip === "KickPass" ? 0.84 : 1.0;
    let rHip = 0;
    let rKnee = 0.12;
    let rBoot = 0;
    if (u < 0.36) {
      const k = smooth01(u / 0.36);
      rHip = 0.66 * intensity * k; // backswing (`+rx` = backward `-Z`)
      rKnee = 0.12 + 1.18 * intensity * k; // knee cocks backward (`<= 75°`, never forward)
      rBoot = 0.24 * intensity * k;
    } else if (u < 0.78) {
      // High-velocity strike whip through ball contact (`u ~ 0.45..0.74`)
      const k = (u - 0.36) / 0.42;
      const whip = smooth01(k);
      rHip = 0.66 * intensity * (1 - whip) + (-0.82 * intensity) * whip;
      rKnee = (0.12 + 1.18 * intensity) * (1 - smooth01(Math.min(1, k * 1.22))) + 0.10 * whip;
      rBoot = 0.24 * intensity * (1 - whip) - 0.18 * intensity * whip;
    } else {
      // Balanced follow-through
      const k = smooth01((u - 0.78) / 0.22);
      rHip = -0.82 * intensity * (1 - 0.22 * k);
      rKnee = 0.10 + 0.28 * intensity * k;
      rBoot = -0.18 * intensity * (1 - 0.5 * k);
    }
    const strikeTwist = Math.sin(u * Math.PI) * 0.26 * intensity;
    // Standing left leg stays firmly planted on `[0, 0, 0]` (`hipRx = -0.10`, `kneeRx = +0.20`, `bootRx = -0.10`)
    return {
      pelvisOffsetY: 0.95,
      pelvisOffsetZ: 0,
      pelvis: [-0.08 * Math.sin(u * Math.PI) * intensity, strikeTwist * 0.35, 0.06 * intensity * Math.sin(u * Math.PI)],
      chest: [0.14 * (1 - u) * intensity - 0.08 * u * intensity, -strikeTwist * 0.65, -0.08 * intensity * Math.sin(u * Math.PI)],
      head: [0.16 * (1 - u * 0.6), 0, 0],
      // Left counterbalance arm sweeps wide across/out as right foot strikes
      armL: [-0.68 * intensity * Math.sin(u * Math.PI) - 0.12, 0, 0.42 + 0.28 * intensity * Math.sin(u * Math.PI)],
      forearmL: [-0.62 - 0.25 * Math.sin(u * Math.PI), 0, 0],
      armR: [0.48 * intensity * Math.sin(u * Math.PI), 0, -0.26],
      forearmR: [-0.54, 0, 0],
      legL: [-0.10, 0, 0.04],
      calfL: [0.20, 0, 0],
      bootL: [-0.10, 0, 0],
      legR: [rHip, 0, -0.04],
      calfR: [clampRange(rKnee, 0, 1.85), 0, 0],
      bootR: [rBoot, 0, 0]
    };
  }

  // 5. Distance-locked Gaits (`Walk_Loop`, `Run`, `Sprint_Loop`)
  //    Calibrated to `STANCE_SPEED_MODEL` (`2.3483`, `4.465`, `5.8429`) with `L_eff = 0.96 m`!
  if (input.clip === "Walk_Loop" || input.clip === "Run" || input.clip === "Sprint_Loop") {
    const isWalk = input.clip === "Walk_Loop";
    const isSprint = input.clip === "Sprint_Loop";
    const strideSin = isWalk ? 0.489 : isSprint ? 0.730 : 0.651;
    const swingKnee = isWalk ? 0.66 : isSprint ? 1.52 : 1.24; // all <= 87 deg (1.52 rad < 110 deg!)
    const stanceKnee = isWalk ? 0.12 : isSprint ? 0.24 : 0.20;
    const torsoLean = isWalk ? 0.07 : isSprint ? 0.26 : 0.17;
    const armAmp = isWalk ? 0.36 : isSprint ? 0.88 : 0.68;
    const elbowBase = isWalk ? -0.44 : isSprint ? -1.42 : -1.18;
    const bounceAmp = isWalk ? 0.016 : isSprint ? 0.046 : 0.036;

    const rightLeg = sampleGaitLeg(cyc, strideSin, swingKnee, stanceKnee);
    const leftLeg = sampleGaitLeg(cyc + 0.5, strideSin, swingKnee, stanceKnee);
    const strideWave = Math.sin(cyc * TAU); // >0 during first half (right stance / left swing)
    const bounce = -Math.cos(cyc * TAU * 2) * bounceAmp;
    const hipTwist = -strideWave * (isWalk ? 0.06 : 0.10); // <= 5.7 deg (under 8 deg twist limit!)

    return {
      pelvisOffsetY: 0.955 + bounce,
      pelvisOffsetZ: 0,
      pelvis: [torsoLean * 0.32, hipTwist, strideWave * 0.035],
      chest: [torsoLean * 0.68, -hipTwist * 1.45, -strideWave * 0.04],
      head: [-torsoLean * 0.55, hipTwist * 0.35, 0],
      // Contralateral arm swing: when right leg is back (`cyc ~ 0.5`), right arm swings forward
      armL: [-rightLeg.hipRx * (armAmp / strideSin), 0, 0.16],
      forearmL: [elbowBase - Math.max(0, rightLeg.hipRx) * 0.25, 0, 0],
      armR: [-leftLeg.hipRx * (armAmp / strideSin), 0, -0.16],
      forearmR: [elbowBase - Math.max(0, leftLeg.hipRx) * 0.25, 0, 0],
      legL: [leftLeg.hipRx, 0, 0.03],
      calfL: [leftLeg.kneeRx, 0, 0],
      bootL: [leftLeg.bootRx, 0, 0],
      legR: [rightLeg.hipRx, 0, -0.03],
      calfR: [rightLeg.kneeRx, 0, 0],
      bootR: [rightLeg.bootRx, 0, 0]
    };
  }

  // 6. `Ready` athletic stance (keeper crouched ready stance vs outfielder dynamic ready bounce; or heart celebration)
  const breath = Math.sin(cyc * TAU);
  const heartCeleb = (input.celebrateT ?? 0) > 0.2 && input.celebrateKind === 3;
  if (heartCeleb) {
    return {
      pelvisOffsetY: 0.95 + breath * 0.012,
      pelvisOffsetZ: 0,
      pelvis: [0.02, 0, 0],
      chest: [-0.06, 0, 0],
      head: [-0.08, breath * 0.08, 0],
      armL: [-1.18, -0.42, -0.28],
      forearmL: [-1.35, 0, -0.35],
      armR: [-1.18, 0.42, 0.28],
      forearmR: [-1.35, 0, 0.35],
      legL: [-0.08, 0, 0.06],
      calfL: [0.16, 0, 0],
      bootL: [-0.08, 0, 0],
      legR: [-0.08, 0, -0.06],
      calfR: [0.16, 0, 0],
      bootR: [-0.08, 0, 0]
    };
  }

  const crouch = isKeeper ? 0.065 : 0.022;
  const kneeIdle = isKeeper ? 0.34 : 0.16;
  return {
    pelvisOffsetY: 0.96 - crouch + breath * 0.012,
    pelvisOffsetZ: 0,
    pelvis: [isKeeper ? 0.12 : 0.05, breath * 0.03, 0],
    chest: [isKeeper ? 0.18 : 0.08, -breath * 0.04, 0],
    head: [isKeeper ? -0.18 : -0.06, breath * 0.05, 0],
    armL: [isKeeper ? -0.52 : -0.14 + breath * 0.05, 0, isKeeper ? 0.42 : 0.18],
    forearmL: [isKeeper ? -0.92 : -0.52, 0, 0],
    armR: [isKeeper ? -0.52 : -0.14 - breath * 0.05, 0, isKeeper ? -0.42 : -0.18],
    forearmR: [isKeeper ? -0.92 : -0.52, 0, 0],
    legL: [-kneeIdle * 0.52, 0, isKeeper ? 0.12 : 0.05],
    calfL: [kneeIdle, 0, 0],
    bootL: [-kneeIdle * 0.48, 0, 0],
    legR: [-kneeIdle * 0.52, 0, isKeeper ? -0.12 : -0.05],
    calfR: [kneeIdle, 0, 0],
    bootR: [-kneeIdle * 0.48, 0, 0]
  };
}

/** Applies a stateless `"ZYX"` Euler pose to all 13 articulated joints of a footballer/keeper/referee rig. */
export function poseArticulatedFootballer(
  lookup: ((nodeId: string) => any) | undefined,
  id: string,
  input: FootballerPoseInput
): FootballerJointPose {
  const pose = computeFootballerJointPose(input);
  if (!lookup) return pose;
  const rot = (suffix: FootballerJointSuffix, e: Euler3) => {
    lookup(`${id}-${suffix}`)?.setRotation?.(e[0], e[1], e[2]);
  };
  const pelvis = lookup(`${id}-pelvis`);
  pelvis?.setPosition?.(0, pose.pelvisOffsetY, pose.pelvisOffsetZ);
  pelvis?.setRotation?.(pose.pelvis[0], pose.pelvis[1], pose.pelvis[2]);
  rot("chest", pose.chest);
  rot("head", pose.head);
  rot("arm-l", pose.armL);
  rot("forearm-l", pose.forearmL);
  rot("arm-r", pose.armR);
  rot("forearm-r", pose.forearmR);
  rot("leg-l", pose.legL);
  rot("calf-l", pose.calfL);
  rot("boot-l", pose.bootL);
  rot("leg-r", pose.legR);
  rot("calf-r", pose.calfR);
  rot("boot-r", pose.bootR);
  return pose;
}

/* -------------------------------------------------------------------------- */
/* Front-Row Articulated Supporter Fans (`fc-fan-0..5`)                       */
/* -------------------------------------------------------------------------- */

const FAN_PALETTES = [
  { jacket: "#b2352f", scarf: "#f2f0e2", trousers: "#1f2b3d", skin: "#d09a6a" },
  { jacket: "#1d3557", scarf: "#d8ff3e", trousers: "#252932", skin: "#8a5f42" },
  { jacket: "#d9e8f7", scarf: "#b2352f", trousers: "#16233e", skin: "#e0b48a" }
] as const;

export function buildArticulatedPitchFanNode(
  index: number,
  variant: 0 | 1 | 2,
  targetHeight: number,
  runtimeFactory?: (nodeId: string) => any
): AuraNodeBuilder<AuraGroupNode> {
  const pal = FAN_PALETTES[variant];
  const id = `fc-fan-${index}`;
  return buildArticulatedFootballerNode(
    id,
    {
      shirt: pal.jacket,
      shorts: pal.trousers,
      socks: pal.trousers,
      skin: pal.skin,
      trim: pal.scarf,
      boots: "#22262e",
      targetHeight,
      isFan: true
    },
    { rawRootName: true, runtimeFactory }
  );
}

/** Statelessly poses front-row supporter `fc-fan-${index}` in `"idle"`, `"cheer"`, or `"pump"`. */
export function poseArticulatedPitchFan(
  lookup: ((nodeId: string) => any) | undefined,
  index: number,
  clip: "idle" | "cheer" | "pump",
  t: number
): void {
  if (!lookup) return;
  const id = `fc-fan-${index}`;
  const ph = t * (clip === "idle" ? 2.1 : 6.4) + index * 0.85;
  const s = Math.sin(ph);
  const bounce = clip === "idle" ? Math.abs(s) * 0.015 : Math.abs(s) * 0.065;
  const pelvis = lookup(`${id}-pelvis`);
  pelvis?.setPosition?.(0, 0.955 + bounce, 0);
  pelvis?.setRotation?.(0, s * 0.06, 0);
  lookup(`${id}-chest`)?.setRotation?.(clip === "idle" ? 0.04 : -0.08 * Math.abs(s), -s * 0.10, s * 0.05);
  lookup(`${id}-head`)?.setRotation?.(clip === "idle" ? -0.04 : -0.14, s * 0.12, 0);
  if (clip === "cheer") {
    lookup(`${id}-arm-l`)?.setRotation?.(-2.55 + s * 0.28, 0, 0.34 + s * 0.12);
    lookup(`${id}-forearm-l`)?.setRotation?.(-0.35, 0, 0);
    lookup(`${id}-arm-r`)?.setRotation?.(-2.55 - s * 0.28, 0, -0.34 + s * 0.12);
    lookup(`${id}-forearm-r`)?.setRotation?.(-0.35, 0, 0);
  } else if (clip === "pump") {
    const pump = Math.max(0, s);
    lookup(`${id}-arm-l`)?.setRotation?.(-0.55, 0, 0.22);
    lookup(`${id}-forearm-l`)?.setRotation?.(-1.05, 0, 0);
    lookup(`${id}-arm-r`)?.setRotation?.(-1.65 - pump * 0.95, 0, -0.22);
    lookup(`${id}-forearm-r`)?.setRotation?.(-0.95 + pump * 0.55, 0, 0);
  } else {
    lookup(`${id}-arm-l`)?.setRotation?.(-0.18 + s * 0.08, 0, 0.18);
    lookup(`${id}-forearm-l`)?.setRotation?.(-0.58, 0, 0);
    lookup(`${id}-arm-r`)?.setRotation?.(-0.18 - s * 0.08, 0, -0.18);
    lookup(`${id}-forearm-r`)?.setRotation?.(-0.58, 0, 0);
  }
}

