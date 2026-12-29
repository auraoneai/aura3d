/**
 * Procedural multi-material 3D art assembly for Aura Hoops 3D (WP-07).
 *
 * Replaces all 22 static clay prop/backdrop GLBs and raw primitive placeholders
 * with true curved/compound sculptural geometry built exclusively via `@aura3d/engine`
 * and `proceduralKernel.ts` (zero `three` imports; WebGPU + WebGL2 dual-backend clean).
 */
import {
  geometry,
  group,
  instances,
  material,
  primitives,
  world,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraModelMaterialOverride,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec,
  type AuraVec3
} from "@aura3d/engine";
import {
  gripQAxis,
  gripQConj,
  gripQFromTo,
  gripQMul,
  gripQRot,
  gripQToEulerZYX,
  gripUnit,
  type GripQuat
} from "@aura3d/engine/game";
import {
  archwayVoussoirSlots,
  articulatedFolkSlots,
  assembleMultiMaterialNode,
  bakeMeshCavityAO,
  bevelBoxMesh,
  bezierCurve2,
  buildGroupedGeometrySpec,
  catmullRomSpline3,
  deformMesh,
  extrudePolygonMesh,
  fbm3,
  hash01,
  icosphereFacetMesh,
  icosphereSmoothMesh,
  latheMesh,
  latticeTrussMesh,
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
  sdfEllipsoid,
  sdfTaperedCapsule,
  smaxPoly,
  sminPoly,
  stratifiedCliffMesh,
  subdivideSmoothMesh,
  taubinSmoothMesh,
  toFlatShaded,
  transformMesh,
  tubeSweepMesh,
  type MultiMatSlot,
  type RawMesh,
  type V3,
  type V4
} from "../../../showcase-port-shared/proceduralKernel";
import { WGSL_CLIP, WGSL_NOISE, wgslStage } from "../../../showcase-port-shared/wgsl-twins";
import type { CourtId } from "../courtRigs";
import {
  BALL_CART,
  SCORER_TABLE,
  SHANGHAI_LAMP,
  SHANGHAI_LAMP_SPOTS,
  STANCHION_BASE,
  STANCHION_NECK,
  STANCHION_NECK_R,
  STANCHION_STRUT,
  STANCHION_STRUT_R
} from "../courtObstacles";
import {
  dualChainLinkFenceSpec,
  dualCheeringSpectatorSpec,
  dualSwishNetSpec,
  dualUrbanCourtSignSpec
} from "../hoopsShaders";
import { HOOP_GLOW } from "../diegetic";

const sdfCapsule = (p: V3, a: V3, b: V3, r: number): number => sdfTaperedCapsule(p, a, b, r, r);
const sdfSmoothUnion = sminPoly;
const sdfSmoothSubtract = (a: number, b: number, k: number): number => smaxPoly(a, -b, k);
const rawMeshMemo = new Map<string, RawMesh>();
function memoizeRawMesh(key: string, build: () => RawMesh): RawMesh {
  const hit = rawMeshMemo.get(key);
  if (hit) return hit;
  const built = build();
  rawMeshMemo.set(key, built);
  return built;
}

const LIGHT_BEAM_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BeamVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vBeamWorld: vec3<f32>,
  @location(1) vBeamNormal: vec3<f32>,
  @location(2) vBeamT: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>
) -> BeamVarying {
  var out: BeamVarying;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vBeamWorld = world.xyz;
  out.vBeamNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.vBeamT = clamp((0.5 * aura.u_beamLength - a_position.y) / max(aura.u_beamLength, 0.001), 0.0, 1.0);
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const LIGHT_BEAM_FRAGMENT_WGSL = wgslStage([WGSL_NOISE], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vBeamWorld: vec3<f32>,
  @location(1) vBeamNormal: vec3<f32>,
  @location(2) vBeamT: f32
) -> @location(0) vec4<f32> {
  let N = normalize(vBeamNormal);
  let V = normalize(aura.u_cameraPosition - vBeamWorld);
  let facing = clamp(abs(dot(N, V)), 0.0, 1.0);
  let edge = pow(facing, aura.u_beamShape.y);
  let axial = pow(1.0 - vBeamT, aura.u_beamShape.x) * smoothstep(0.0, 0.05, vBeamT);
  let q = vBeamWorld / max(aura.u_beamNoise.y, 0.01) - vec3<f32>(0.0, aura.u_time * aura.u_beamNoise.z, 0.0);
  let dust = a3dFbm2(q.xz + vec2<f32>(q.y * 0.73, q.y * 1.19), 3);
  let density = 1.0 + (dust - 0.5) * 2.0 * aura.u_beamNoise.x;
  let a = clamp(edge * axial * density * aura.u_beamIntensity * 0.8, 0.0, 1.0);
  return vec4<f32>(aura.u_beamColor * a, a);
}`);

/** Wraps `material.lightBeam` with its paired WGSL stage so `backend: "auto"` has zero custom-shader gaps. */
export function pairedLightBeamMaterial(options: Parameters<typeof material.lightBeam>[0] = {}): AuraMaterialSpec {
  const base = material.lightBeam(options);
  return material.custom({
    ...base.custom!,
    wgsl: { vertex: LIGHT_BEAM_VERTEX_WGSL, fragment: LIGHT_BEAM_FRAGMENT_WGSL }
  });
}

/* -------------------------------------------------------------------------- */
/* Ergonomic Kernel Adapters                                                  */
/* -------------------------------------------------------------------------- */

function combineRaw(meshes: readonly RawMesh[]): RawMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const hasColors = meshes.some(
    (m) => m.colors && (m.colors.length === (m.positions.length / 3) * 4 || m.colors.length === m.positions.length)
  );
  const colors: number[] = [];
  for (const m of meshes) {
    const vCount = m.positions.length / 3;
    const vOff = positions.length / 3;
    for (let i = 0; i < m.positions.length; i++) positions.push(m.positions[i]!);
    for (let i = 0; i < m.normals.length; i++) normals.push(m.normals[i]!);
    for (let i = 0; i < m.uvs.length; i++) uvs.push(m.uvs[i]!);
    if (hasColors) {
      if (m.colors && m.colors.length === vCount * 4) {
        for (let i = 0; i < m.colors.length; i++) colors.push(m.colors[i]!);
      } else if (m.colors && m.colors.length === vCount * 3) {
        for (let i = 0; i < vCount; i++) {
          colors.push(m.colors[i * 3]!, m.colors[i * 3 + 1]!, m.colors[i * 3 + 2]!, 1);
        }
      } else {
        for (let i = 0; i < vCount; i++) colors.push(1, 1, 1, 1);
      }
    }
    for (let i = 0; i < m.indices.length; i++) indices.push(m.indices[i]! + vOff);
  }
  const allAnalytic = meshes.length > 0 && meshes.every((m) => m.analyticNormals === true);
  return {
    positions,
    normals,
    uvs,
    indices,
    ...(hasColors ? { colors } : {}),
    ...(allAnalytic ? { analyticNormals: true } : {})
  };
}

function paintedSingleMeshNode(
  name: string,
  parts: readonly { readonly mesh: RawMesh; readonly color: string }[],
  mat: AuraMaterialSpec,
  opts: {
    readonly id?: string;
    readonly position?: AuraVec3;
    readonly rotation?: AuraVec3;
    readonly scale?: AuraVec3;
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
  } = {}
): AuraNodeBuilder<AuraSceneNode> {
  const merged = bakeMeshCavityAO(combineRaw(parts.map((p) => paintMeshColors(p.mesh, p.color))), 0.34);
  const spec = mergeRawMeshes([merged]);
  return geometry.custom(spec, {
    ...(opts.id ? { id: opts.id } : {}),
    name,
    material: mat,
    ...(opts.position ? { position: opts.position } : {}),
    ...(opts.rotation ? { rotation: opts.rotation } : {}),
    ...(opts.scale ? { scale: opts.scale } : {}),
    castShadow: opts.castShadow ?? false,
    receiveShadow: opts.receiveShadow ?? true
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

const place = (src: RawMesh, pos?: V3, rot?: V3, scale?: number | V3): RawMesh =>
  transformMesh(src, { pos, rot, scale });

const box = (wx: number, wy: number, wz: number, bevel = 0.02): RawMesh =>
  bevelBoxMesh(wx, wy, wz, bevel);

function tube(pts: readonly V3[], radius: number | readonly number[], radialSegs = 8, cap = true): RawMesh {
  const spine: V4[] = pts.map((p, i) => [
    p[0],
    p[1],
    p[2],
    typeof radius === "number" ? radius : (radius[i] ?? radius[radius.length - 1] ?? 0.02)
  ]);
  if (!cap && spine.length >= 2) {
    // Zero-radius ends skip end-cap generation cleanly on closed rings
    return tubeSweepMesh(spine, radialSegs, false);
  }
  return tubeSweepMesh(spine, radialSegs, false);
}

interface SuperSection {
  readonly y: number;
  readonly rx: number;
  readonly rz: number;
  readonly roundness?: number;
  readonly twist?: number;
}

function loftSuper(sections: readonly SuperSection[], segs = 12, capEnds = true): RawMesh {
  const rings: V3[][] = sections.map((s) => {
    const exp = Math.max(0.25, Math.min(2, 2 - (s.roundness ?? 0.5) * 1.1));
    const tw = s.twist ?? 0;
    const ct = Math.cos(tw), st = Math.sin(tw);
    const ring: V3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const lx = Math.sign(ca) * Math.pow(Math.abs(ca), exp) * s.rx;
      const lz = Math.sign(sa) * Math.pow(Math.abs(sa), exp) * s.rz;
      ring.push([lx * ct - lz * st, s.y, lx * st + lz * ct]);
    }
    return ring;
  });
  return loftSectionsMesh(rings, capEnds, false);
}

function circleRingPts(cx: number, cy: number, cz: number, r: number, segs: number, axis: "y" | "z" = "y"): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    if (axis === "y") pts.push([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r]);
    else pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz]);
  }
  return pts;
}

function multiNode(
  name: string,
  parts: readonly { readonly mesh: RawMesh; readonly material: AuraMaterialSpec }[],
  opts: {
    readonly id?: string;
    readonly position?: AuraVec3;
    readonly rotation?: AuraVec3;
    readonly scale?: number | AuraVec3;
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
  } = {}
): AuraNodeBuilder<AuraSceneNode> {
  const slots: MultiMatSlot[] = parts.map((p, idx) => ({ mesh: p.mesh, materialIndex: idx }));
  const mats: AuraMaterialSpec[] = parts.map((p) => p.material);
  return assembleMultiMaterialNode(name, slots, mats, opts) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

function singleMeshNode(
  name: string,
  meshes: readonly RawMesh[],
  mat: AuraMaterialSpec,
  opts: {
    readonly position?: AuraVec3;
    readonly rotation?: AuraVec3;
    readonly scale?: AuraVec3;
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
  } = {}
): AuraNodeBuilder<AuraSceneNode> {
  const spec = mergeRawMeshes(meshes);
  return geometry.custom(spec, {
    name,
    material: mat,
    ...(opts.position ? { position: opts.position } : {}),
    ...(opts.rotation ? { rotation: opts.rotation } : {}),
    ...(opts.scale ? { scale: opts.scale } : {}),
    castShadow: opts.castShadow ?? false,
    receiveShadow: opts.receiveShadow ?? true
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/** Restyles the 15-joint streetball athletes with `material.fabric` mesh sheen + `material.sneakerMesh` / `material.sneakerRubber` finish. */
export function buildAthleteRestyleOverrides(
  kit: { readonly jersey: string; readonly shorts: string; readonly socks: string },
  lookOriginal: boolean
): AuraModelMaterialOverride[] {
  const jerseyFabric = material.fabric({ color: kit.jersey, roughness: 0.62, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.45, sheenRoughness: 0.5 });
  const shortsFabric = material.fabric({ color: kit.shorts, roughness: 0.64, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.4, sheenRoughness: 0.52 });
  const sneakerUpper = material.sneakerMesh({ color: "#e2e8f0", roughness: 0.66, clearcoat: 0, envMapIntensity: 0.12, sheen: 0.16 });
  const sneakerSole = material.sneakerRubber({ color: "#111827", roughness: 0.78 });
  const fabricOverride = (target: RegExp, spec: AuraMaterialSpec, color: string): AuraModelMaterialOverride => ({
    target,
    color,
    colorMode: "replace",
    replaceTextures: true,
    roughness: spec.roughness ?? 0.62,
    metallic: 0,
    clearcoat: 0,
    envMapIntensity: 0.10,
    ...(lookOriginal ? {} : { sheen: spec.sheen ?? 0.18, sheenColor: color, sheenRoughness: spec.sheenRoughness ?? 0.62 })
  });
  return [
    fabricOverride(/-kit$/, jerseyFabric, kit.jersey),
    fabricOverride(/-shorts$/, shortsFabric, kit.shorts),
    ...(lookOriginal
      ? []
      : [
        {
          target: /-body$/,
          roughness: sneakerUpper.roughness! * 0.48 + sneakerSole.roughness! * 0.34,
          metallic: 0,
          clearcoat: 0,
          envMapIntensity: 0.10
        }
      ])
  ];
}

/* -------------------------------------------------------------------------- */
/* 1. Regulation Hoop Stanchion, Tempered Glass Backboard, Rim & Basketball   */
/* -------------------------------------------------------------------------- */

export function buildHoopStanchionNode(rigOverrides: readonly AuraModelMaterialOverride[], lookOriginal = false): AuraNodeBuilder<AuraSceneNode> {
  const postTone = (rigOverrides[0]?.color as AuraColor | undefined) ?? "#8a9199";
  const steelMat = material.brushedMetal({
    color: postTone,
    roughness: rigOverrides[0]?.roughness ?? 0.32,
    metallic: rigOverrides[0]?.metallic ?? 0.92,
    envMapIntensity: lookOriginal ? 0.85 : 0.6
  });
  const hardwareColor = lookOriginal ? "#b9c2cc" : "#6f7680";
  const padColor = lookOriginal ? "#2b3038" : "#1d222b";
  const padSeamColor = "#ff7a1a";
  const padMat = material.fabric({ color: "#fffef9", roughness: 0.78, sheen: 0.28 });

  const gussets: RawMesh[] = [place(box(1.06, 0.08, 1.12, 0.018), [0, 0.04, 0])];
  for (const [gx, gz, yaw] of [[-0.22, 0, 0], [0.22, 0, 0], [0, -0.22, Math.PI / 2], [0, 0.22, Math.PI / 2]] as const) {
    gussets.push(place(box(0.035, 0.38, 0.44, 0.008), [gx, 0.22, gz], [0, yaw, 0]));
  }

  // centreline, struts and base come from courtObstacles.ts, which builds the ball and body colliders from the same numbers
  const neckCurve = catmullRomSpline3(STANCHION_NECK.map((p): V3 => [p[0], p[1], p[2]]), 6);
  const mainPost = tube(neckCurve, STANCHION_NECK_R, 16);
  const strutL = tube(STANCHION_STRUT.map(([x, y, z]): V3 => [-x, y, z]), STANCHION_STRUT_R, 10);
  const strutR = tube(STANCHION_STRUT.map(([x, y, z]): V3 => [x, y, z]), STANCHION_STRUT_R, 10);

  const hFrame = combineRaw([
    place(box(1.06, 0.07, 0.07, 0.012), [0, 3.52, 1.26]),
    place(box(1.06, 0.07, 0.07, 0.012), [0, 3.12, 1.26]),
    place(box(0.07, 0.48, 0.07, 0.012), [-0.46, 3.32, 1.26]),
    place(box(0.07, 0.48, 0.07, 0.012), [0.46, 3.32, 1.26]),
    ...([[-0.42, -0.44], [0.42, -0.44], [-0.42, 0.44], [0.42, 0.44]] as const).map(([bx, bz]) =>
      place(latheMesh([[0, 0], [0.032, 0], [0.032, 0.045], [0.018, 0.065], [0, 0.065]], 8), [bx, 0.08, bz])
    )
  ]);

  const padMesh = subdivideSmoothMesh(
    loftSuper([
      { y: 0.08, rx: 0.21, rz: 0.23, roundness: 0.35 },
      { y: 0.22, rx: 0.22, rz: 0.24, roundness: 0.35 },
      { y: 1.78, rx: 0.2, rz: 0.22, roundness: 0.4 },
      { y: 1.92, rx: 0.15, rz: 0.16, roundness: 0.5 }
    ], 14, true),
    1,
    0.45
  );
  const seamRibs = combineRaw([0.36, 0.86, 1.36, 1.76].map((y) => tube(circleRingPts(0, y, 0, 0.216, 16, "y"), 0.014, 8, false)));

  const postNode = paintedSingleMeshNode(
    "hoop-stanchion-steel",
    [
      { mesh: combineRaw([...gussets, mainPost, strutL, strutR]), color: postTone },
      { mesh: hFrame, color: hardwareColor }
    ],
    material.brushedMetal({ ...steelMat, color: "#ffffff" } as any),
    { castShadow: true, receiveShadow: true }
  );
  const padNode = paintedSingleMeshNode(
    "hoop-stanchion-pad",
    [
      { mesh: padMesh, color: padColor },
      { mesh: seamRibs, color: padSeamColor }
    ],
    padMat,
    { castShadow: false, receiveShadow: true }
  );

  return group("hoop-stanchion-rig", [postNode, padNode], { position: [STANCHION_BASE[0], 0, STANCHION_BASE[1]] }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

export interface BackboardBuildOptions {
  readonly overrides: readonly AuraModelMaterialOverride[];
  readonly boardZ: number;
  readonly boardHalfW: number;
  readonly boardY0: number;
  readonly boardY1: number;
  readonly rimY: number;
  readonly lookOriginal: boolean;
}

export function buildTemperedBackboardNode(opts: BackboardBuildOptions): AuraNodeBuilder<AuraSceneNode> {
  const pivotY = 3.35;
  const w = opts.boardHalfW * 2;
  const h = opts.boardY1 - opts.boardY0;
  const cy = (opts.boardY0 + opts.boardY1) * 0.5 - pivotY;
  const rimLocalY = opts.rimY - pivotY;

  const glassMat = opts.lookOriginal
    ? material.lacquer({ color: "#eef3f7", roughness: 0.28, opacity: 0.72 })
    : material.studioGlass({
      tint: (opts.overrides[0]?.color as AuraColor | undefined) ?? "#edf7fc",
      roughness: opts.overrides[0]?.roughness ?? 0.02,
      transmission: opts.overrides[0]?.transmission ?? 0.92,
      thickness: 0.06,
      ior: 1.54,
      // Faint reflections and a satin frame: a pale pane with white edges flashed against the night sky as the camera panned.
      clearcoat: 0.35,
      clearcoatRoughness: 0.02,
      envMapIntensity: 0.5
    });
  const frameMat = opts.lookOriginal
    ? material.brushedMetal({ color: "#c4ccd6", roughness: 0.2, envMapIntensity: 1.65 })
    : material.brushedMetal({ color: "#5d646e", roughness: 0.42, envMapIntensity: 0.6 });
  const squareMat = opts.lookOriginal
    ? material.lacquer({ color: "#ffffff", roughness: 0.14, clearcoat: 0.9, clearcoatRoughness: 0.06 })
    : material.lacquer({ color: "#8d939b", roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.3 });
  const padMat = material.sneakerRubber({ color: "#1a1f28", roughness: 0.84 });
  // Broadcast LED shot-clock housing & vibrant emissive LED strips (visible in hero view & reflected in the maple floor)
  const ledBorderMat = material.emissive({ color: "#3b1008", emissive: "#ff4414", emissiveIntensity: HOOP_GLOW.boardFrame, practical: true });
  const shotClockHousingMat = material.studioMetal({ color: "#141820", roughness: 0.26, envMapIntensity: 1.2 });
  const shotClockDigitsMat = material.emissive({ color: "#3a0906", emissive: "#ff331a", emissiveIntensity: HOOP_GLOW.clockDigits, practical: true });
  const shotClockAmberMat = material.emissive({ color: "#3a2206", emissive: "#ffbb38", emissiveIntensity: HOOP_GLOW.clockBars, practical: true });

  const glassPane = place(box(w - 0.08, h - 0.08, 0.036, 0.008), [0, cy, 0.024]);
  const frameBars = combineRaw([
    place(box(w, 0.048, 0.056, 0.01), [0, opts.boardY1 - pivotY - 0.02, 0.024]),
    place(box(w, 0.048, 0.056, 0.01), [0, opts.boardY0 - pivotY + 0.02, 0.024]),
    place(box(0.048, h, 0.056, 0.01), [-opts.boardHalfW + 0.02, cy, 0.024]),
    place(box(0.048, h, 0.056, 0.01), [opts.boardHalfW - 0.02, cy, 0.024]),
    place(box(0.042, h - 0.1, 0.034, 0.006), [-0.34, cy, -0.014]),
    place(box(0.042, h - 0.1, 0.034, 0.006), [0.34, cy, -0.014])
  ]);
  const zTape = 0.048;
  const shooterSquare = combineRaw([
    place(box(0.61, 0.038, 0.01, 0.003), [0, rimLocalY + 0.48, zTape]),
    place(box(0.61, 0.038, 0.01, 0.003), [0, rimLocalY + 0.055, zTape]),
    place(box(0.038, 0.462, 0.01, 0.003), [-0.286, rimLocalY + 0.268, zTape]),
    place(box(0.038, 0.462, 0.01, 0.003), [0.286, rimLocalY + 0.268, zTape]),
    place(box(w - 0.12, 0.03, 0.008, 0.002), [0, opts.boardY1 - pivotY - 0.065, zTape]),
    place(box(w - 0.12, 0.03, 0.008, 0.002), [0, opts.boardY0 - pivotY + 0.065, zTape]),
    place(box(0.03, h - 0.12, 0.008, 0.002), [-opts.boardHalfW + 0.065, cy, zTape]),
    place(box(0.03, h - 0.12, 0.008, 0.002), [opts.boardHalfW - 0.065, cy, zTape])
  ]);
  const lowerPad = combineRaw([
    place(box(w + 0.03, 0.068, 0.082, 0.018), [0, opts.boardY0 - pivotY - 0.01, 0.024]),
    place(box(0.068, 0.24, 0.082, 0.016), [-opts.boardHalfW - 0.004, opts.boardY0 - pivotY + 0.1, 0.024]),
    place(box(0.068, 0.24, 0.082, 0.016), [opts.boardHalfW + 0.004, opts.boardY0 - pivotY + 0.1, 0.024])
  ]);
  const topY = opts.boardY1 - pivotY;
  const ledBorder = combineRaw([
    place(box(w - 0.06, 0.024, 0.016, 0.004), [0, topY - 0.045, zTape + 0.005]),
    place(box(w - 0.06, 0.02, 0.016, 0.004), [0, opts.boardY0 - pivotY + 0.045, zTape + 0.005]),
    place(box(0.024, h - 0.08, 0.016, 0.004), [-opts.boardHalfW + 0.045, cy, zTape + 0.005]),
    place(box(0.024, h - 0.08, 0.016, 0.004), [opts.boardHalfW - 0.045, cy, zTape + 0.005])
  ]);
  const clockHousing = combineRaw([
    place(box(0.08, 0.14, 0.06, 0.008), [-0.22, topY + 0.06, 0.02]),
    place(box(0.08, 0.14, 0.06, 0.008), [0.22, topY + 0.06, 0.02]),
    place(box(0.76, 0.36, 0.16, 0.018), [0, topY + 0.28, 0.02])
  ]);
  // Crisp seven-segment-style "24" LED cluster on the backboard-mounted shot clock
  const clockRedLeds = combineRaw([
    // Left digit "2"
    place(box(0.14, 0.028, 0.014, 0.003), [-0.14, topY + 0.37, 0.102]),
    place(box(0.028, 0.09, 0.014, 0.003), [-0.08, topY + 0.33, 0.102]),
    place(box(0.14, 0.028, 0.014, 0.003), [-0.14, topY + 0.285, 0.102]),
    place(box(0.028, 0.09, 0.014, 0.003), [-0.20, topY + 0.24, 0.102]),
    place(box(0.14, 0.028, 0.014, 0.003), [-0.14, topY + 0.195, 0.102]),
    // Right digit "4"
    place(box(0.028, 0.095, 0.014, 0.003), [0.06, topY + 0.33, 0.102]),
    place(box(0.14, 0.028, 0.014, 0.003), [0.12, topY + 0.285, 0.102]),
    place(box(0.028, 0.19, 0.014, 0.003), [0.18, topY + 0.285, 0.102])
  ]);
  const clockAmberBar = combineRaw([
    place(box(0.68, 0.022, 0.014, 0.003), [0, topY + 0.435, 0.102]),
    place(box(0.68, 0.022, 0.014, 0.003), [0, topY + 0.135, 0.102])
  ]);

  return multiNode(
    "hoop-backboard",
    [
      { mesh: frameBars, material: frameMat },
      { mesh: shooterSquare, material: squareMat },
      { mesh: lowerPad, material: padMat },
      ...(opts.lookOriginal ? [] : [
        { mesh: clockHousing, material: shotClockHousingMat },
        { mesh: ledBorder, material: ledBorderMat },
        { mesh: clockRedLeds, material: shotClockDigitsMat },
        { mesh: clockAmberBar, material: shotClockAmberMat }
      ]),
      { mesh: glassPane, material: glassMat }
    ],
    { id: "backboard-assembly", position: [0, pivotY, opts.boardZ], castShadow: false, receiveShadow: true }
  );
}

export interface RimBuildOptions {
  readonly overrides: readonly AuraModelMaterialOverride[];
  readonly rim: AuraVec3;
  readonly rimR: number;
  /** Ring centreline radius (m). When set with `tubeR` it overrides the legacy `rimR - 0.012` ring, so the drawn rim can equal the physics rim (shotPhysics RING_R / TUBE_R). */
  readonly ringR?: number;
  /** Ring tube radius (m); legacy default 0.013. */
  readonly tubeR?: number;
  readonly boardZ: number;
  readonly lookOriginal: boolean;
}

/** The drawn ring of `buildBreakawayRimNode`: centreline radius and tube radius. */
export function rimRingDims(opts: Pick<RimBuildOptions, "rimR" | "ringR" | "tubeR">): { ringR: number; tubeR: number } {
  return { ringR: opts.ringR ?? opts.rimR - 0.012, tubeR: opts.tubeR ?? 0.013 };
}

export function buildBreakawayRimNode(opts: RimBuildOptions): AuraNodeBuilder<AuraSceneNode> {
  const orange = (opts.overrides[0]?.color as AuraColor | undefined) ?? "#e04f16";
  const rimPaintMat = material.clearcoatPaint({
    color: orange,
    roughness: opts.lookOriginal ? 0.34 : 0.14,
    clearcoat: opts.lookOriginal ? 0.45 : 0.96,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.45
  });
  const collarMetalMat = material.studioMetal({ color: "#c4ccd6", roughness: 0.2, envMapIntensity: 1.4 });

  const throatZ = opts.boardZ - opts.rim[2] + 0.055;
  const { ringR: ringCenterR, tubeR: ringTubeR } = rimRingDims(opts);
  // under-rim braces scale with the ring so they stay under its outer half (never inside the opening a ball drops through)
  const k = ringCenterR / 0.243;
  const rimParts: RawMesh[] = [
    tube(circleRingPts(0, 0, 0, ringCenterR, 36, "y"), ringTubeR, 12, false),
    tube([[-0.14 * k, -0.02, -0.2 * k], [-0.21 * k, -0.01, -0.11 * k]], 0.0095, 8),
    tube([[0.14 * k, -0.02, -0.2 * k], [0.21 * k, -0.01, -0.11 * k]], 0.0095, 8)
  ];
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    const hx = Math.cos(a) * (ringCenterR - 0.004);
    const hz = Math.sin(a) * (ringCenterR - 0.004);
    rimParts.push(tube([[hx * 0.97, -0.008, hz * 0.97], [hx, -0.028, hz], [hx * 1.02, -0.01, hz * 1.02]], 0.004, 6));
  }

  const springCoil = (sx: number): RawMesh => {
    const pts: V3[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const ang = t * Math.PI * 6;
      pts.push([sx + Math.cos(ang) * 0.016, -0.055 + Math.sin(ang) * 0.016, throatZ + 0.02 + t * 0.075]);
    }
    return tube(pts, 0.0045, 6);
  };
  const collarMesh = combineRaw([
    place(box(0.17, 0.125, 0.095, 0.012), [0, -0.032, throatZ + 0.042]),
    place(box(0.13, 0.026, 0.08, 0.006), [0, -0.004, throatZ + 0.085]),
    springCoil(-0.042),
    springCoil(0.042)
  ]);

  return group(
    "hoop-rim",
    [
      singleMeshNode("hoop-rim-collar", [collarMesh], collarMetalMat, { castShadow: false, receiveShadow: true }),
      singleMeshNode("hoop-rim-ring", [combineRaw(rimParts)], rimPaintMat, { castShadow: true, receiveShadow: true })
    ],
    { position: [opts.rim[0], opts.rim[1], opts.rim[2]] }
  ) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

/** Net collar radius for a ring of centreline radius `ringR` (0.236 on the legacy 0.243 ring): it hangs just inside the ring centreline. */
export const netCollarRadius = (ringR = 0.243): number => ringR - 0.007;

export function buildTautNetTopNode(rimY: number, lookOriginal: boolean, ringR = 0.243): AuraNodeBuilder<AuraSceneNode> {
  const collarR = netCollarRadius(ringR);
  const ptsA: V3[] = [];
  const ptsB: V3[] = [];
  const segs = 60;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const scallop = -0.013 * Math.abs(Math.sin(a * 6));
    const twist = 0.0035 * Math.cos(a * 24);
    const twistY = 0.0035 * Math.sin(a * 24);
    ptsA.push([Math.cos(a) * (collarR + twist), scallop + twistY, Math.sin(a) * (collarR + twist)]);
    ptsB.push([Math.cos(a) * (collarR - twist), scallop - twistY, Math.sin(a) * (collarR - twist)]);
  }
  const mat = lookOriginal
    ? material.pbr({ color: "#e8e8e0", roughness: 0.7 })
    : material.fabric({ color: "#eef2f6", roughness: 0.62, sheen: 0.35 });
  return singleMeshNode("net-top", [tube(ptsA, 0.0055, 7, false), tube(ptsB, 0.005, 7, false)], mat, {
    position: [0, rimY - 0.024, 0],
    castShadow: false,
    receiveShadow: false
  });
}

export function buildTautNetSkirtNode(rimY: number, isRucker: boolean, lookOriginal: boolean, ringR = 0.243): AuraNodeBuilder<AuraSceneNode> {
  // the lathe profile's top radius is 0.5: scale it so the skirt meets the collar (0.47 on the legacy ring)
  const sxz = (netCollarRadius(ringR) / 0.236) * 0.47;
  const profile = bezierCurve2([0.5, -0.5], [0.36, -0.18], [0.42, 0.22], [0.5, 0.5], 16);
  const skirtMesh = latheMesh(profile, 28);
  const mat = lookOriginal
    ? material.pbr({ color: "#e8e8e0", roughness: 0.7, opacity: 0.24 })
    : material.custom(dualSwishNetSpec(isRucker));
  return singleMeshNode("net-skirt", [skirtMesh], mat, {
    position: [0, rimY - 0.24, 0],
    scale: [sxz, 0.44, sxz],
    castShadow: false,
    receiveShadow: false
  });
}

export interface BasketballBuildOptions {
  readonly overrides: readonly AuraModelMaterialOverride[];
  readonly radius: number;
  readonly checkSpotZ: number;
  readonly lookOriginal: boolean;
}

/**
 * 8-panel pebbled composite leather basketball with recessed black rubber channel ribs.
 * Centered at local `[0, radius, 0]` (lowest point at local `y = 0`) so `placeBall` spins about its exact geometric center.
 */
export function buildPebbledBasketballNode(opts: BasketballBuildOptions): AuraNodeBuilder<AuraSceneNode> {
  const r = opts.radius;
  // Smooth-shaded 1280-tri sphere (detail-2 icosphere + one Loop pass), re-projected to the true radius with exact
  // radial normals so the hero ball silhouette stays round at close camera range (pebbling lives in the normal map).
  const rawSphere = subdivideSmoothMesh(icosphereSmoothMesh(r, 2, 0, 77), 1, 0.5);
  for (let i = 0; i < rawSphere.positions.length; i += 3) {
    const px = rawSphere.positions[i]!, py = rawSphere.positions[i + 1]!, pz = rawSphere.positions[i + 2]!;
    const len = Math.hypot(px, py, pz) || 1;
    const ux = px / len, uy = py / len, uz = pz / len;
    const pebble = (fbm3(ux * 18, uy * 18, uz * 18, 2) - 0.5) * 0.0012;
    const rr = r + pebble;
    rawSphere.positions[i] = ux * rr;
    rawSphere.positions[i + 1] = uy * rr + r;
    rawSphere.positions[i + 2] = uz * rr;
    rawSphere.normals[i] = ux;
    rawSphere.normals[i + 1] = uy;
    rawSphere.normals[i + 2] = uz;
  }

  const seamR = r * 1.003;
  const seamTubeR = 0.0034;
  const segs = 40;
  const equator: V3[] = [];
  const meridianX: V3[] = [];
  const meridianZ: V3[] = [];
  const saddle: V3[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    equator.push([Math.cos(t) * seamR, r, Math.sin(t) * seamR]);
    meridianX.push([0, r + Math.cos(t) * seamR, Math.sin(t) * seamR]);
    meridianZ.push([Math.cos(t) * seamR, r + Math.sin(t) * seamR, 0]);
    const sx = 0.62 * Math.cos(t) + 0.38 * Math.cos(3 * t);
    const sz = 0.62 * Math.sin(t) - 0.38 * Math.sin(3 * t);
    const sy = Math.sqrt(Math.max(0.02, 1 - sx * sx - sz * sz)) * Math.sin(2 * t);
    const sl = Math.hypot(sx, sy, sz) || 1;
    saddle.push([(sx / sl) * seamR, r + (sy / sl) * seamR, (sz / sl) * seamR]);
  }
  const seamsMesh = combineRaw([
    tube(equator, seamTubeR, 6, false),
    tube(meridianX, seamTubeR, 6, false),
    tube(meridianZ, seamTubeR, 6, false),
    tube(saddle, seamTubeR, 6, false)
  ]);

  const leatherMat = opts.lookOriginal
    ? material.pbr({ color: "#ffffff", roughness: 0.68 })
    : material.physical({
      color: "#ffffff",
      roughness: opts.overrides[0]?.roughness ?? 0.46,
      clearcoat: opts.overrides[0]?.clearcoat ?? 0.42,
      clearcoatRoughness: 0.28,
      sheen: opts.overrides[0]?.sheen ?? 0.38,
      sheenColor: "#ffbe82",
      envMapIntensity: opts.overrides[0]?.envMapIntensity ?? 1.15,
      normal: material.proceduralTextures.rubber({ scale: 42, strength: 0.65, contrast: 0.85 })
    });

  return paintedSingleMeshNode(
    "ball-live",
    [
      { mesh: rawSphere, color: opts.lookOriginal ? "#d85d1a" : "#d8480a" },
      { mesh: seamsMesh, color: "#0b0d10" }
    ],
    leatherMat,
    { id: "ball-live", position: [0, 0.98, opts.checkSpotZ], castShadow: true, receiveShadow: true }
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Standing Crowd Silhouettes, Courtside Props, Rucker & Venice Venues     */
/* -------------------------------------------------------------------------- */

export interface ArticulatedSpectatorSlotSpecs {
  readonly coat: AuraCustomGeometrySpec;
  readonly trim: AuraCustomGeometrySpec;
  readonly skin: AuraCustomGeometrySpec;
  readonly headwear: AuraCustomGeometrySpec;
  readonly trousers: AuraCustomGeometrySpec;
}

export interface StandingSpectatorParts {
  readonly wardrobe: AuraCustomGeometrySpec;
  readonly skin: AuraCustomGeometrySpec;
  readonly bottoms: AuraCustomGeometrySpec;
}

let cachedArticulatedCrowd: ArticulatedSpectatorSlotSpecs | undefined;
let cachedSpectatorB: AuraCustomGeometrySpec | undefined;
let cachedSpectatorC: AuraCustomGeometrySpec | undefined;
let cachedPartsB: StandingSpectatorParts | undefined;
let cachedPartsC: StandingSpectatorParts | undefined;

function partitionArticulatedSpectatorMeshes(seed: number, wearingHat: boolean): {
  readonly coat: RawMesh[];
  readonly trim: RawMesh[];
  readonly skin: RawMesh[];
  readonly headwear: RawMesh[];
  readonly trousers: RawMesh[];
} {
  const folkSlots = articulatedFolkSlots({
    height: 1.72,
    coatMat: 0,
    trimMat: 1,
    skinMat: 2,
    hairHatMat: 3,
    trouserMat: 4,
    shoeMat: 4,
    wearingHat,
    seed
  });
  const bySlot = (idx: number): RawMesh[] => folkSlots.filter((s) => s.materialIndex === idx).map((s) => s.mesh);
  return {
    coat: bySlot(0),
    trim: bySlot(1),
    skin: bySlot(2),
    headwear: bySlot(3),
    trousers: bySlot(4)
  };
}

/**
 * Partitioned `articulatedFolkSlots` geometry specs (two bent arms + hands, two legs + shoes,
 * tailored coat/torso, collar/belt trim, neck + head, and brimmed stadium cap) for 5-draw
 * per-instance multi-colored `instances.custom` stadium crowd batching.
 */
export function getArticulatedSpectatorSlots(): ArticulatedSpectatorSlotSpecs {
  if (!cachedArticulatedCrowd) {
    const p = partitionArticulatedSpectatorMeshes(19, true);
    cachedArticulatedCrowd = {
      coat: mergeRawMeshes(p.coat),
      trim: mergeRawMeshes(p.trim),
      skin: mergeRawMeshes(p.skin),
      headwear: mergeRawMeshes(p.headwear),
      trousers: mergeRawMeshes(p.trousers)
    };
  }
  return cachedArticulatedCrowd;
}

/** Multi-part hardware-instancing geometry specs for standing bleacher spectators (`material.pbr`, `clearcoat: 0`). */
export function getStandingSpectatorParts(variant: "B" | "C"): StandingSpectatorParts {
  if (variant === "B") {
    if (!cachedPartsB) {
      const p = partitionArticulatedSpectatorMeshes(19, true);
      cachedPartsB = {
        wardrobe: mergeRawMeshes([...p.coat, ...p.trim, ...p.headwear]),
        skin: mergeRawMeshes(p.skin),
        bottoms: mergeRawMeshes(p.trousers)
      };
    }
    return cachedPartsB;
  }
  if (!cachedPartsC) {
    const p = partitionArticulatedSpectatorMeshes(37, false);
    cachedPartsC = {
      wardrobe: mergeRawMeshes([...p.coat, ...p.trim, ...p.headwear]),
      skin: mergeRawMeshes(p.skin),
      bottoms: mergeRawMeshes(p.trousers)
    };
  }
  return cachedPartsC;
}

/** Single-draw instancing geometry spec for standing bleacher spectators (`material.pbr` with `clearcoat: 0`). */
export function getStandingSpectatorSpec(variant: "B" | "C"): AuraCustomGeometrySpec {
  if (variant === "B") {
    if (!cachedSpectatorB) {
      const p = partitionArticulatedSpectatorMeshes(19, true);
      cachedSpectatorB = mergeRawMeshes([...p.coat, ...p.trim, ...p.skin, ...p.headwear, ...p.trousers]);
    }
    return cachedSpectatorB;
  }
  if (!cachedSpectatorC) {
    const p = partitionArticulatedSpectatorMeshes(37, false);
    cachedSpectatorC = mergeRawMeshes([...p.coat, ...p.trim, ...p.skin, ...p.headwear, ...p.trousers]);
  }
  return cachedSpectatorC;
}

export function standingCrowdPbrMaterial(light = 1): AuraMaterialSpec {
  return material.custom(dualCheeringSpectatorSpec(0.72, 0.14, light));
}

export function standingCrowdTrimMaterial(light = 1): AuraMaterialSpec {
  return material.custom(dualCheeringSpectatorSpec(0.62, 0.18, light));
}

export function standingCrowdSkinMaterial(light = 1): AuraMaterialSpec {
  return material.custom(dualCheeringSpectatorSpec(0.66, 0.10, light));
}

export function standingCrowdHeadwearMaterial(light = 1): AuraMaterialSpec {
  return material.custom(dualCheeringSpectatorSpec(0.74, 0.12, light));
}

export function standingCrowdBottomsMaterial(light = 1): AuraMaterialSpec {
  return material.custom(dualCheeringSpectatorSpec(0.84, 0.08, light));
}

/** Multi-material courtside tubular chrome ball cart cradling 6 composite-leather basketballs. */
export function buildTubularBallCartNode(): AuraNodeBuilder<AuraSceneNode> {
  const chromeMat = material.studioMetal({ color: "#dce4ee", roughness: 0.14, envMapIntensity: 1.55 });
  const wheelMat = material.sneakerRubber({ color: "#15181e", roughness: 0.9 });
  const ballMat = material.physical({
    color: "#d95b18",
    roughness: 0.6,
    clearcoat: 0.2,
    sheen: 0.18,
    normal: material.proceduralTextures.rubber({ scale: 30, strength: 0.4, contrast: 0.75 })
  });

  const W = BALL_CART.halfW, D = BALL_CART.halfD;
  const frameParts: RawMesh[] = [
    tube([[-W, 0.1, -D], [-W, 0.98, -D], [-W, 1.08, 0], [-W, 0.98, D], [-W, 0.1, D]], 0.018, 10),
    tube([[W, 0.1, -D], [W, 0.98, -D], [W, 1.08, 0], [W, 0.98, D], [W, 0.1, D]], 0.018, 10)
  ];
  for (const ry of [0.34, 0.72]) {
    for (const rz of [-0.14, 0.14]) frameParts.push(tube([[-W, ry, rz], [W, ry, rz]], 0.014, 8));
  }
  for (const x of [-0.42, -0.14, 0.14, 0.42]) {
    frameParts.push(tube([[x, 0.14, -D], [x, 0.88, -D]], 0.009, 6));
    frameParts.push(tube([[x, 0.14, D], [x, 0.88, D]], 0.009, 6));
  }

  const wheels: RawMesh[] = [];
  for (const [wx, wz] of [[-W, -D], [W, -D], [-W, D], [W, D]] as const) {
    const wheel = latheMesh([[0, -0.02], [0.052, -0.02], [0.055, 0], [0.052, 0.02], [0, 0.02]], 12);
    wheels.push(place(wheel, [wx, 0.055, wz], [0, 0, Math.PI / 2]));
  }

  const balls: RawMesh[] = [];
  const unitBall = icosphereFacetMesh(0.115, 2, 0.002, 19);
  for (const [ry, count] of [[0.43, 3], [0.81, 3]] as const) {
    for (let i = 0; i < count; i++) {
      balls.push(place(unitBall, [(i - 1) * 0.34, ry, 0], [i * 0.7, i * 1.1, 0]));
    }
  }

  return multiNode(
    "ball-rack",
    [
      { mesh: combineRaw(frameParts), material: chromeMat },
      { mesh: combineRaw(wheels), material: wheelMat },
      { mesh: combineRaw(balls), material: ballMat }
    ],
    { position: [BALL_CART.x, 0, BALL_CART.z], rotation: [0, BALL_CART.yaw, 0], castShadow: false, receiveShadow: true }
  );
}

/** Championship streetball chalice trophy resting on the 0.78 m scorer's table (`"trophy-case"`). */
export function buildChampionshipTrophyNode(lookOriginal: boolean): AuraNodeBuilder<AuraSceneNode> {
  const plinthMat = material.lacquer({ color: "#221610", roughness: 0.2 });
  const goldMat = material.studioMetal({ color: "#f6c453", roughness: 0.14, envMapIntensity: 1.65 });
  const crownBallMat = material.clearcoatPaint({ color: "#e86a1c", roughness: 0.16, clearcoat: 0.92 });

  const plinth = combineRaw([
    place(box(0.38, 0.08, 0.38, 0.014), [0, 0.04, 0]),
    place(box(0.3, 0.14, 0.3, 0.014), [0, 0.15, 0])
  ]);
  const chalice = latheMesh(
    [[0, 0.22], [0.11, 0.22], [0.09, 0.26], [0.042, 0.38], [0.055, 0.5], [0.145, 0.68], [0.165, 0.86], [0.18, 0.96], [0.155, 0.97], [0.12, 0.74], [0, 0.68]],
    24
  );
  const handleL = tube([[-0.13, 0.66, 0], [-0.25, 0.78, 0], [-0.24, 0.93, 0], [-0.16, 0.94, 0]], 0.016, 8);
  const handleR = tube([[0.13, 0.66, 0], [0.25, 0.78, 0], [0.24, 0.93, 0], [0.16, 0.94, 0]], 0.016, 8);
  const plaque = place(box(0.2, 0.075, 0.015, 0.004), [0, 0.15, 0.152]);
  const finialBall = place(icosphereFacetMesh(0.095, 2, 0.002, 31), [0, 1.05, 0]);

  return multiNode(
    "trophy-case",
    [
      { mesh: plinth, material: plinthMat },
      { mesh: combineRaw([chalice, handleL, handleR, plaque]), material: goldMat },
      { mesh: finialBall, material: crownBallMat }
    ],
    { id: "trophy-case", position: [SCORER_TABLE.x, lookOriginal ? 0 : SCORER_TABLE.height, SCORER_TABLE.z], rotation: [0, SCORER_TABLE.yaw, 0], castShadow: false, receiveShadow: true }
  );
}

/** Grounded scorer's table (top at y = 0.78 m) + LED fascia + contoured courtside team benches & coolers (batched by material). */
export function buildProceduralCourtsideTableNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const steelMat = material.brushedMetal({ color: "#78828e", roughness: 0.3, envMapIntensity: 1.35 });
  const woodMat = material.lacquer({ color: "#432919", roughness: 0.24 });
  const ledMat = material.emissive({ color: "#1c1208", emissive: "#ff8c2b", emissiveIntensity: 0.85, practical: true });
  const coolerMat = material.clearcoatPaint({ color: "#e04f16", roughness: 0.22, clearcoat: 0.8 });

  const tablePos: V3 = [SCORER_TABLE.x, 0, SCORER_TABLE.z];
  const tableRot: V3 = [0, SCORER_TABLE.yaw, 0];
  const allSteel: RawMesh[] = [
    place(
      combineRaw([
        tube([[-0.82, 0, -0.38], [-0.72, 0.74, -0.34], [-0.72, 0.74, 0.34], [-0.82, 0, 0.38]], 0.028, 8),
        tube([[0.82, 0, -0.38], [0.72, 0.74, -0.34], [0.72, 0.74, 0.34], [0.82, 0, 0.38]], 0.028, 8),
        tube([[-0.76, 0.22, 0], [0.76, 0.22, 0]], 0.022, 8)
      ]),
      tablePos,
      tableRot
    )
  ];
  const allWood: RawMesh[] = [
    place(
      combineRaw([
        place(box(SCORER_TABLE.halfW * 2, 0.06, SCORER_TABLE.halfD * 2, 0.014), [0, SCORER_TABLE.height - 0.03, 0]),
        place(box(1.74, 0.54, 0.04, 0.01), [0, 0.44, 0.42])
      ]),
      tablePos,
      tableRot
    )
  ];
  const allLed: RawMesh[] = [
    place(
      combineRaw([
        place(box(1.48, 0.14, 0.02, 0.005), [0, 0.46, 0.445]),
        place(box(0.24, 0.16, 0.12, 0.01), [-0.62, 0.86, 0.18])
      ]),
      tablePos,
      tableRot
    )
  ];
  const allCoolers: RawMesh[] = [];
  const unitCooler = latheMesh([[0, 0], [0.19, 0], [0.2, 0.48], [0.215, 0.52], [0.19, 0.56], [0, 0.56]], 14);

  for (const bx of [-10.4, 10.4] as const) {
    const faceSign = bx < 0 ? 1 : -1;
    const benchPos: V3 = [bx, 0, 3.8];
    allSteel.push(
      place(
        combineRaw(
          [-1.5, 0, 1.5].map((lz) =>
            tube([[faceSign * 0.18, 0, lz], [faceSign * 0.16, 0.44, lz], [-faceSign * 0.18, 0.44, lz], [-faceSign * 0.22, 0.82, lz]], 0.024, 8)
          )
        ),
        benchPos
      )
    );
    allWood.push(
      place(
        combineRaw([
          place(box(0.46, 0.055, 3.8, 0.012), [0, 0.46, 0]),
          place(box(0.05, 0.28, 3.74, 0.01), [-faceSign * 0.22, 0.72, 0])
        ]),
        benchPos
      )
    );
    allCoolers.push(place(unitCooler, [bx, 0, 3.8 + 2.28]));
  }

  return [
    multiNode(
      "courtside-scorer-table",
      [
        { mesh: combineRaw(allSteel), material: steelMat },
        { mesh: combineRaw(allWood), material: woodMat },
        { mesh: combineRaw(allLed), material: ledMat },
        { mesh: combineRaw(allCoolers), material: coolerMat }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Rucker Park coursed brick mural wall with limestone coping, streetball spray-art relief & iron sconces. */
export function buildRuckerMuralWallNode(position: AuraVec3, yaw: number): AuraNodeBuilder<AuraSceneNode> {
  const brickMat = material.matteClay({ color: "#6d3628", roughness: 0.9 });
  const copingMat = material.ceramic({ color: "#cfc6b4", roughness: 0.52, clearcoat: 0.18 });
  const muralOrange = material.clearcoatPaint({ color: "#ff7a1a", roughness: 0.28, clearcoat: 0.78 });
  const muralCyan = material.clearcoatPaint({ color: "#2cc7e8", roughness: 0.28, clearcoat: 0.78 });
  const ironMat = material.brushedMetal({ color: "#2a2e35", roughness: 0.4 });
  const lampGlow = material.emissive({ color: "#3a2610", emissive: "#ffb347", emissiveIntensity: 2.2, practical: true });

  const wallBody = combineRaw([
    place(box(11.2, 4.1, 0.52, 0.03), [0, 2.05, 0]),
    place(box(0.74, 4.35, 0.72, 0.03), [-5.5, 2.175, 0]),
    place(box(0.74, 4.35, 0.72, 0.03), [5.5, 2.175, 0]),
    place(box(0.62, 4.25, 0.64, 0.025), [0, 2.125, 0])
  ]);
  const coping = combineRaw([
    place(box(12.1, 0.18, 0.78, 0.025), [0, 4.22, 0]),
    place(box(11.8, 0.26, 0.64, 0.02), [0, 0.13, 0])
  ]);
  const orangeArt = combineRaw([
    place(box(3.8, 1.9, 0.04, 0.01), [-2.65, 2.25, 0.27], [0, 0, 0.05]),
    place(latheMesh([[0, -0.03], [0.82, -0.03], [0.82, 0.03], [0, 0.03]], 20), [2.65, 2.25, 0.28], [Math.PI / 2, 0, 0])
  ]);
  const cyanArt = combineRaw([
    place(box(3.6, 1.75, 0.035, 0.01), [2.65, 2.2, 0.265], [0, 0, -0.04]),
    place(box(1.9, 0.42, 0.05, 0.01), [-2.65, 2.35, 0.295], [0, 0, -0.14])
  ]);
  const ironSconces = combineRaw([-3.2, 3.2].map((sx) => tube([[sx, 3.55, 0.24], [sx, 3.85, 0.56], [sx, 3.68, 0.78]], 0.028, 8)));
  const sconceBulbs = combineRaw(
    [-3.2, 3.2].map((sx) => place(latheMesh([[0, -0.08], [0.11, -0.04], [0.14, 0.05], [0, 0.07]], 12), [sx, 3.62, 0.78]))
  );

  return multiNode(
    "mural-wall",
    [
      { mesh: wallBody, material: brickMat },
      { mesh: coping, material: copingMat },
      { mesh: orangeArt, material: muralOrange },
      { mesh: cyanArt, material: muralCyan },
      { mesh: ironSconces, material: ironMat },
      { mesh: sconceBulbs, material: lampGlow }
    ],
    { position, rotation: [0, yaw, 0], castShadow: false, receiveShadow: true }
  );
}

/** Rucker Park flanking covered VIP bleachers with lattice truss posts & curved corrugated canopy (batched across placements). */
export function buildCoveredBleacherCanopyNodes(
  placements: readonly { readonly name: string; readonly position: AuraVec3; readonly yaw: number }[]
): AuraNodeBuilder<AuraSceneNode>[] {
  if (placements.length === 0) return [];
  const steelMat = material.brushedMetal({ color: "#7d8690", roughness: 0.34 });
  const plankMat = material.lacquer({ color: "#c2662d", roughness: 0.34 });
  const roofMat = material.studioMetal({ color: "#3b434d", roughness: 0.36, envMapIntensity: 1.15 });
  const valanceMat = material.fabric({ color: "#ff7a1a", roughness: 0.78, sheen: 0.42 });

  const frame = combineRaw([
    place(latticeTrussMesh({ span: [0.36, 3.6, 0.36], bays: 5, chordRadius: 0.022 }), [-3.4, 1.8, -0.9]),
    place(latticeTrussMesh({ span: [0.36, 3.6, 0.36], bays: 5, chordRadius: 0.022 }), [3.4, 1.8, -0.9]),
    tube([[-3.5, 0, 1.1], [-3.5, 3.95, 1.1]], 0.045, 8),
    tube([[3.5, 0, 1.1], [3.5, 3.95, 1.1]], 0.045, 8),
    place(latticeTrussMesh({ span: [7.4, 0.28, 0.28], bays: 8, chordRadius: 0.018 }), [0, 3.78, 1.05])
  ]);
  const seats = combineRaw([0, 1, 2].map((r) => place(box(6.8, 0.09, 0.42, 0.015), [0, 0.46 * (r + 1), 0.7 - r * 0.72])));
  const canopyCurve: [number, number][] = [[-1.35, 3.55], [-0.4, 3.82], [0.55, 4.02], [1.45, 4.08]];
  const roofSheet = place(
    extrudePolygonMesh([...canopyCurve, ...[...canopyCurve].reverse().map(([z, y]): [number, number] => [z, y - 0.07])], 7.6),
    [0, 0, 0],
    [0, Math.PI / 2, 0]
  );
  const valance = place(box(7.55, 0.26, 0.04, 0.008), [0, 3.92, 1.44]);

  const allFrames: RawMesh[] = [];
  const allSeats: RawMesh[] = [];
  const allRoofs: RawMesh[] = [];
  const allValances: RawMesh[] = [];
  for (const p of placements) {
    const pos: V3 = [p.position[0], p.position[1], p.position[2]];
    const rot: V3 = [0, p.yaw, 0];
    allFrames.push(place(frame, pos, rot));
    allSeats.push(place(seats, pos, rot));
    allRoofs.push(place(roofSheet, pos, rot));
    allValances.push(place(valance, pos, rot));
  }

  return [
    multiNode(
      "covered-bleachers",
      [
        { mesh: combineRaw(allFrames), material: steelMat },
        { mesh: combineRaw(allSeats), material: plankMat },
        { mesh: combineRaw(allRoofs), material: roofMat },
        { mesh: combineRaw(allValances), material: valanceMat }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Rucker Park galvanized lattice floodlight towers (batched into 3 draws) + sodium lamp banks + `material.lightBeam` volumetric shafts. */
export function buildRuckerFloodlightTowerNodes(lookOriginal: boolean): AuraNodeBuilder<AuraSceneNode>[] {
  const towerSteel = material.brushedMetal({ color: "#8a9199", roughness: 0.32, envMapIntensity: 1.35 });
  const hoodMetal = material.studioMetal({ color: "#2d323a", roughness: 0.28 });
  const sodiumLens = material.emissive({ color: "#4a3010", emissive: "#ffb347", emissiveIntensity: 6.2, practical: true });

  const mast = combineRaw([
    place(box(0.78, 0.24, 0.78, 0.03), [0, 0.12, 0]),
    place(latticeTrussMesh({ span: [0.48, 8.6, 0.48], bays: 10, chordRadius: 0.024 }), [0, 4.42, 0]),
    place(latticeTrussMesh({ span: [2.1, 0.34, 0.34], bays: 4, chordRadius: 0.02 }), [0, 8.85, 0.15])
  ]);
  const hoods = combineRaw(
    [-0.72, -0.24, 0.24, 0.72].map((lx) => place(box(0.38, 0.28, 0.32, 0.02), [lx, 9.08, 0.28], [0.42, 0, 0]))
  );
  const lenses = combineRaw(
    [-0.72, -0.24, 0.24, 0.72].map((lx) => place(box(0.32, 0.2, 0.04, 0.006), [lx, 9.01, 0.42], [0.42, 0, 0]))
  );

  const allMasts: RawMesh[] = [];
  const allHoods: RawMesh[] = [];
  const allLenses: RawMesh[] = [];
  const beams: AuraNodeBuilder<AuraSceneNode>[] = [];
  const beamMat = pairedLightBeamMaterial({
    color: "#ffb347",
    intensity: 0.2,
    length: 9.2,
    falloff: 1.35,
    edgeSoftness: 1.6,
    noise: 0.3,
    noiseScale: 2.8,
    noiseSpeed: 0.2
  });

  for (const [x, z] of [[-11, -7], [11, -7], [-11, 13], [11, 13]] as const) {
    const yaw = Math.atan2(-x, 4 - z);
    const pos: V3 = [x, 0, z];
    const rot: V3 = [0, yaw, 0];
    allMasts.push(place(mast, pos, rot));
    allHoods.push(place(hoods, pos, rot));
    allLenses.push(place(lenses, pos, rot));
    // Note: on the new look, `courtOverheadBeamNodes` in `courtRigs.ts` renders the 4 sodium flood shafts,
    // so only `lookOriginal` needs the standalone cone shafts here (avoiding duplicate additive cones).
    if (lookOriginal) {
      const sx = x * 0.92, sy = 8.95, sz = z * 0.92;
      const dx = -sx, dy = 0.6 - sy, dz = 4 - sz;
      const len = Math.hypot(dx, dy, dz) || 1;
      const ux = dx / len, uy = dy / len, uz = dz / len;
      const beamLen = 9.2;
      const cx = sx + ux * beamLen * 0.5, cy = sy + uy * beamLen * 0.5, cz = sz + uz * beamLen * 0.5;
      const dot = -uy;
      const qx = -uz, qy = 0, qz = ux, qw = 1 + dot;
      const ql = Math.hypot(qx, qy, qz, qw) || 1;
      beams.push(
        primitives.cone({
          name: `flood-lightbeam-${x}-${z}`,
          position: [cx, cy, cz],
          quaternion: [qx / ql, qy / ql, qz / ql, qw / ql],
          params: { radius: 2.15, height: beamLen, radialSegments: 24, heightSegments: 6, openEnded: true },
          castShadow: false,
          receiveShadow: false,
          material: beamMat
        }) as unknown as AuraNodeBuilder<AuraSceneNode>
      );
    }
  }

  const hoodSteel = material.brushedMetal({ color: "#2d323a", roughness: 0.34, envMapIntensity: 1.15 });
  return [
    multiNode(
      "rucker-flood-towers",
      [
        { mesh: combineRaw(allMasts), material: towerSteel },
        { mesh: combineRaw(allHoods), material: hoodSteel },
        { mesh: combineRaw(allLenses), material: sodiumLens }
      ],
      { castShadow: false, receiveShadow: true }
    ),
    ...beams
  ];
}

/** Rucker Park trussed overhead LED scoreboard & dual shot-clock gantry (`"scoreboard-rig"`). */
export function buildScoreboardGantryNode(): AuraNodeBuilder<AuraSceneNode> {
  const trussMat = material.brushedMetal({ color: "#8c96a2", roughness: 0.26, envMapIntensity: 1.45 });
  const cabinetMat = material.studioMetal({ color: "#141820", roughness: 0.24 });
  const accentTrimMat = material.clearcoatPaint({ color: "#ff7a1a", roughness: 0.18, clearcoat: 0.92 });
  const shotClockLed = material.emissive({ color: "#380906", emissive: "#ff3a1f", emissiveIntensity: 0.6, practical: true });

  const gantryTruss = combineRaw([
    place(latticeTrussMesh({ span: [0.46, 6.2, 0.46], bays: 8, chordRadius: 0.024 }), [-3.65, 3.1, -0.35]),
    place(latticeTrussMesh({ span: [0.46, 6.2, 0.46], bays: 8, chordRadius: 0.024 }), [3.65, 3.1, -0.35]),
    place(latticeTrussMesh({ span: [8.1, 0.46, 0.46], bays: 9, chordRadius: 0.022 }), [0, 6.38, -0.35]),
    place(box(0.9, 0.18, 0.9, 0.025), [-3.65, 0.09, -0.35]),
    place(box(0.9, 0.18, 0.9, 0.025), [3.65, 0.09, -0.35])
  ]);
  const cabinet = combineRaw([
    place(box(6.65, 2.42, 0.34, 0.035), [0, 5.4, 0]),
    place(box(0.92, 0.86, 0.28, 0.025), [-2.45, 7.08, 0]),
    place(box(0.92, 0.86, 0.28, 0.025), [2.45, 7.08, 0])
  ]);
  const trim = combineRaw([
    place(box(6.74, 0.09, 0.38, 0.015), [0, 6.63, 0]),
    place(box(6.74, 0.09, 0.38, 0.015), [0, 4.17, 0])
  ]);
  const clockFaces = combineRaw([
    place(box(0.72, 0.64, 0.04, 0.008), [-2.45, 7.08, 0.14]),
    place(box(0.72, 0.64, 0.04, 0.008), [2.45, 7.08, 0.14])
  ]);

  return multiNode(
    "scoreboard-rig",
    [
      { mesh: gantryTruss, material: trussMat },
      { mesh: cabinet, material: cabinetMat },
      { mesh: trim, material: accentTrimMat },
      { mesh: clockFaces, material: shotClockLed }
    ],
    { position: [0, 0, -12.5], castShadow: false, receiveShadow: true }
  );
}

/** Venice Beach slatted coastal timber lifeguard tower with wrap-around deck, studioGlass cab & rescue buoy. */
export function buildVeniceLifeguardTowerNode(position: AuraVec3, yaw: number): AuraNodeBuilder<AuraSceneNode> {
  const sunbleachedWood = material.lacquer({ color: "#d8cdb8", roughness: 0.56, clearcoat: 0.24 });
  const trimBlue = material.clearcoatPaint({ color: "#2b7ca8", roughness: 0.3, clearcoat: 0.72 });
  const cabGlass = material.studioGlass({ tint: "#cdebf5", roughness: 0.03, transmission: 0.88, thickness: 0.05 });
  const buoyRed = material.clearcoatPaint({ color: "#e6392e", roughness: 0.18, clearcoat: 0.92 });

  const pilings = combineRaw([
    tube([[-1.05, 0, -1.05], [-0.82, 1.85, -0.82]], 0.085, 8),
    tube([[1.05, 0, -1.05], [0.82, 1.85, -0.82]], 0.085, 8),
    tube([[-1.05, 0, 1.05], [-0.82, 1.85, 0.82]], 0.085, 8),
    tube([[1.05, 0, 1.05], [0.82, 1.85, 0.82]], 0.085, 8),
    tube([[-0.98, 0.45, 0.98], [0.86, 1.65, 0.86]], 0.045, 6),
    tube([[0.98, 0.45, 0.98], [-0.86, 1.65, 0.86]], 0.045, 6),
    place(box(2.85, 0.14, 2.85, 0.02), [0, 1.9, 0]),
    place(box(1.88, 1.12, 1.88, 0.025), [0, 2.52, -0.1]),
    ...([[-0.88, -0.98], [0.88, -0.98], [-0.88, 0.78], [0.88, 0.78]] as const).map(([px, pz]) =>
      place(box(0.11, 0.96, 0.11, 0.012), [px, 3.52, pz])
    ),
    tube([[-0.42, 1.88, -1.35], [-0.42, 0.04, -2.95]], 0.05, 6),
    tube([[0.42, 1.88, -1.35], [0.42, 0.04, -2.95]], 0.05, 6),
    ...[0.2, 0.45, 0.7, 0.95, 1.2, 1.45, 1.7].map((sy, idx) => place(box(0.78, 0.05, 0.22, 0.008), [0, sy, -2.85 + idx * 0.22]))
  ]);
  const roofAndRails = combineRaw([
    place(
      loftSuper([
        { y: 3.98, rx: 1.38, rz: 1.42, roundness: 0.08 },
        { y: 4.46, rx: 0.18, rz: 0.55, roundness: 0.2 }
      ], 12, true),
      [0, 0, -0.08]
    ),
    tube([[-1.34, 2.74, 1.34], [1.34, 2.74, 1.34], [1.34, 2.74, -1.34]], 0.036, 8),
    tube([[-1.34, 2.74, 1.34], [-1.34, 2.74, -1.34]], 0.036, 8)
  ]);
  const windows = combineRaw([
    place(box(1.68, 0.78, 0.035, 0.006), [0, 3.52, 0.78]),
    place(box(1.68, 0.78, 0.035, 0.006), [0, 3.52, -0.98]),
    place(box(0.035, 0.78, 1.68, 0.006), [-0.88, 3.52, -0.1]),
    place(box(0.035, 0.78, 1.68, 0.006), [0.88, 3.52, -0.1])
  ]);
  const buoy = place(latheMesh([[0, -0.38], [0.075, -0.28], [0.09, 0.12], [0.065, 0.32], [0, 0.4]], 14), [0.72, 2.46, 1.38], [0, 0, 0.24]);

  return multiNode(
    "lifeguard-tower",
    [
      { mesh: pilings, material: sunbleachedWood },
      { mesh: roofAndRails, material: trimBlue },
      { mesh: windows, material: cabGlass },
      { mesh: buoy, material: buoyRed }
    ],
    { position, rotation: [0, yaw, 0], castShadow: false, receiveShadow: true }
  );
}

/** Venice Beach curved ringed-trunk coastal palms with arching pinnate frond crowns (batched across placements). */
export function buildVenicePalmTreeNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const trunkMat = material.matteClay({ color: "#7b5e46", roughness: 0.92 });
  const frondMat = material.physical({ color: "#3b6e3c", roughness: 0.68, sheen: 0.26, sheenColor: "#89b86c" });
  const spots: readonly [number, number, number, number][] = [
    [-12, -8, 1.0, 0.4],
    [12.5, -10, 1.2, -0.55],
    [-14, 12, 0.9, 1.1],
    [14, 14, 1.05, -1.3],
    [-9, 16, 0.82, 2.2]
  ];

  const allTrunks: RawMesh[] = [];
  const allFronds: RawMesh[] = [];
  spots.forEach(([x, z, s, yaw], idx) => {
    const h = 6.4 * s;
    const lean = 0.65 * s;
    const spine = catmullRomSpline3(
      [[0, 0, 0], [lean * 0.25, h * 0.34, lean * 0.1], [lean * 0.72, h * 0.68, -lean * 0.12], [lean, h, 0]],
      6
    );
    const trunk = tube(spine, spine.map((_, i) => (0.21 - (i / spine.length) * 0.08) * s), 10);
    const fronds: RawMesh[] = [];
    for (let f = 0; f < 9; f++) {
      const a = (f / 9) * Math.PI * 2 + idx * 0.37;
      const len = (2.15 + (f % 3) * 0.22) * s;
      const ca = Math.cos(a), sa = Math.sin(a);
      const frondCurve = catmullRomSpline3(
        [
          [lean, h - 0.05, 0],
          [lean + ca * len * 0.42, h + 0.42 * s, sa * len * 0.42],
          [lean + ca * len * 0.82, h - 0.12 * s, sa * len * 0.82],
          [lean + ca * len, h - 0.68 * s, sa * len]
        ],
        4
      );
      fronds.push(tube(frondCurve, frondCurve.map((_, k) => (0.095 - (k / frondCurve.length) * 0.065) * s), 5));
    }
    const pos: V3 = [x, 0, z];
    const rot: V3 = [0, yaw, 0];
    allTrunks.push(place(trunk, pos, rot));
    allFronds.push(place(combineRaw(fronds), pos, rot));
  });

  return [
    multiNode(
      "venice-palms",
      [
        { mesh: combineRaw(allTrunks), material: trunkMat },
        { mesh: combineRaw(allFronds), material: frondMat }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/* -------------------------------------------------------------------------- */
/* 3. Athens, Manila, Shanghai, Orbit, Enclosures & Multi-Tier Bleachers      */
/* -------------------------------------------------------------------------- */

/** Athens Rooftop whitewashed Cycladic arcade loggia, stone voussoir arches & Aegean blue cupola (`"venue-shell"`). */
export function buildAthensVenueShellNode(): AuraNodeBuilder<AuraSceneNode> {
  const stuccoMat = material.ceramic({ color: "#f0ebe1", roughness: 0.76, clearcoat: 0.08 });
  const domeBlueMat = material.lacquer({ color: "#1f6fd1", roughness: 0.24, clearcoat: 0.85 });
  const terracottaMat = material.matteClay({ color: "#b86441", roughness: 0.78 });
  const timberMat = material.lacquer({ color: "#6d482e", roughness: 0.52 });

  const basePiers: RawMesh[] = [
    place(box(22.4, 0.42, 3.2, 0.03), [0, 0.21, 0]),
    place(box(22.8, 0.32, 3.5, 0.03), [0, 4.65, 0])
  ];
  const keystonePiers: RawMesh[] = [];
  for (const ax of [-7.5, -2.5, 2.5, 7.5]) {
    basePiers.push(place(box(0.78, 3.1, 0.82, 0.03), [ax - 2.1, 1.95, 0.6]));
    if (ax === 7.5) basePiers.push(place(box(0.78, 3.1, 0.82, 0.03), [ax + 2.1, 1.95, 0.6]));
    const archSlots = archwayVoussoirSlots({
      radius: 1.55,
      thickness: 0.42,
      depth: 0.78,
      voussoirs: 9,
      stoneMatA: 0,
      stoneMatB: 0,
      keystoneMat: 2
    });
    for (const s of archSlots) {
      const m = place(s.mesh, [ax, 3.1, 0.6]);
      if (s.materialIndex === 2) keystonePiers.push(m);
      else basePiers.push(m);
    }
  }
  basePiers.push(place(latheMesh([[0, 4.8], [2.45, 4.8], [2.45, 6.05], [2.25, 6.15], [0, 6.15]], 20), [0, 0, -0.2]));
  const blueCupola = place(
    latheMesh([[0, 6.1], [2.32, 6.1], [2.18, 6.85], [1.45, 7.55], [0.45, 7.95], [0, 8.08]], 24),
    [0, 0, -0.2]
  );
  const cornice = combineRaw([place(box(23.2, 0.22, 3.75, 0.025), [0, 4.9, 0]), ...keystonePiers]);
  const pergola = combineRaw([-9, -6, -3, 0, 3, 6, 9].map((rx) => place(box(0.16, 0.22, 4.2, 0.015), [rx, 4.42, 0.9])));

  return multiNode(
    "venue-shell",
    [
      { mesh: combineRaw(basePiers), material: stuccoMat },
      { mesh: blueCupola, material: domeBlueMat },
      { mesh: cornice, material: terracottaMat },
      { mesh: pergola, material: timberMat }
    ],
    { position: [0, 0, -22], castShadow: false, receiveShadow: true }
  );
}

/** Manila Barangay barrel-vault corrugated steel court canopy on curved bowstring trusses (`"manila-canopy"`). */
export function buildManilaBarangayCanopyNode(): AuraNodeBuilder<AuraSceneNode> {
  const trussSteel = material.brushedMetal({ color: "#5e6670", roughness: 0.38, envMapIntensity: 1.2 });
  const galvRoof = material.studioMetal({ color: "#767e87", roughness: 0.42, envMapIntensity: 1.1 });
  const bannerFabric = material.fabric({ color: "#ffe14d", roughness: 0.78, sheen: 0.45 });

  const archPts: [number, number][] = [];
  for (let i = 0; i <= 18; i++) {
    const u = -1 + (2 * i) / 18;
    archPts.push([u * 16.9, 9.05 + (1 - u * u) * 3.25]);
  }
  const vaultRoof = extrudePolygonMesh(
    [...archPts, ...[...archPts].reverse().map(([x, y]): [number, number] => [x, y - 0.14])],
    36.4
  );
  const trusses: RawMesh[] = [];
  for (const tz of [-13, -6.5, -1, 4.5, 10, 15, 20]) {
    trusses.push(tube(archPts.map(([x, y]): V3 => [x, y - 0.32, tz]), 0.09, 8));
    trusses.push(tube([[-16.4, 8.85, tz], [16.4, 8.85, tz]], 0.065, 6));
  }
  const banners = combineRaw([
    place(box(32.6, 0.58, 0.05, 0.01), [0, 8.75, -17.9]),
    place(box(32.6, 0.58, 0.05, 0.01), [0, 8.75, 17.9])
  ]);

  return multiNode(
    "manila-canopy",
    [
      { mesh: vaultRoof, material: galvRoof },
      { mesh: combineRaw(trusses), material: trussSteel },
      { mesh: banners, material: bannerFabric }
    ],
    { position: [0, 0, 3.5], castShadow: false, receiveShadow: true }
  );
}

/** Manila side corrugated rain-awning pavilions (`corrugated-roof-w/e`, batched across placements). */
export function buildManilaCorrugatedShedNodes(
  placements: readonly { readonly name: string; readonly position: AuraVec3; readonly yaw: number }[]
): AuraNodeBuilder<AuraSceneNode>[] {
  if (placements.length === 0) return [];
  const frameMat = material.brushedMetal({ color: "#555c65", roughness: 0.44 });
  const sheetMat = material.studioMetal({ color: "#6f5d4e", roughness: 0.48, envMapIntensity: 0.95 });
  const wallMat = material.matteClay({ color: "#4b4036", roughness: 0.88 });

  const cols = combineRaw(
    [[-3.8, -1.6], [3.8, -1.6], [-3.8, 1.6], [3.8, 1.6]].map(([cx, cz]) =>
      tube([[cx!, 0, cz!], [cx!, cz! > 0 ? 5.1 : 4.3, cz!]], 0.09, 8)
    )
  );
  const wall = place(box(7.8, 3.1, 0.28, 0.02), [0, 1.55, -1.6]);
  const pitchedSheet = place(box(8.6, 0.12, 4.4, 0.015), [0, 4.78, 0.1], [-0.22, 0, 0]);

  const allCols: RawMesh[] = [];
  const allWalls: RawMesh[] = [];
  const allSheets: RawMesh[] = [];
  for (const p of placements) {
    const pos: V3 = [p.position[0], p.position[1], p.position[2]];
    const rot: V3 = [0, p.yaw, 0];
    allCols.push(place(cols, pos, rot));
    allWalls.push(place(wall, pos, rot));
    allSheets.push(place(pitchedSheet, pos, rot));
  }

  return [
    multiNode(
      "manila-corrugated-sheds",
      [
        { mesh: combineRaw(allCols), material: frameMat },
        { mesh: combineRaw(allWalls), material: wallMat },
        { mesh: combineRaw(allSheets), material: sheetMat }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Manila Barangay warm tungsten festoon lamp strings, ceramic sockets & soft `material.lightBeam` cones. */
export function buildManilaFestoonLampNodes(bulbPositions: readonly AuraVec3[], lampEmissive: number): AuraNodeBuilder<AuraSceneNode>[] {
  const cableMat = material.sneakerRubber({ color: "#1b1a18", roughness: 0.82 });
  const socketMat = material.ceramic({ color: "#ebe6dc", roughness: 0.28 });
  const bulbMat = material.emissive({ color: "#5a3a18", emissive: "#ffb46b", emissiveIntensity: lampEmissive, practical: true });
  const beamMat = pairedLightBeamMaterial({
    color: "#ffb46b",
    intensity: 0.18,
    length: 5.4,
    falloff: 1.45,
    edgeSoftness: 1.7,
    noise: 0.28,
    noiseScale: 2.2,
    noiseSpeed: 0.18
  });

  const cables = combineRaw(
    [-6.4, 6.4].map((x) => {
      const pts: V3[] = [];
      for (let i = 0; i <= 24; i++) {
        const z = -10.5 + (i / 24) * 25.5;
        const sag = -0.14 * Math.abs(Math.sin(((z + 9) / 4.5) * Math.PI));
        pts.push([x, 5.88 + sag, z]);
      }
      return tube(pts, 0.016, 6);
    })
  );
  const sockets = combineRaw(
    bulbPositions.map(([bx, by, bz]) =>
      place(latheMesh([[0, 0], [0.16, 0.01], [0.065, 0.07], [0.05, 0.12], [0, 0.12]], 12), [bx, by + 0.06, bz])
    )
  );
  const globes = combineRaw(
    bulbPositions.map(([bx, by, bz]) =>
      place(latheMesh([[0, -0.1], [0.075, -0.07], [0.088, 0.01], [0.045, 0.09], [0, 0.1]], 12), [bx, by, bz])
    )
  );

  const fixtureNode = multiNode(
    "manila-festoon-rig",
    [
      { mesh: cables, material: cableMat },
      { mesh: sockets, material: socketMat },
      { mesh: globes, material: bulbMat }
    ],
    { castShadow: false, receiveShadow: false }
  );

  const beams: AuraNodeBuilder<AuraSceneNode>[] = [-6.4, 6.4].flatMap((sx) =>
    [-4.5, 9].map((sz, idx) =>
      primitives.cone({
        name: `manila-festoon-beam-${sx < 0 ? "w" : "e"}-${idx}`,
        position: [sx, 5.5 - 2.7, sz],
        params: { radius: 1.85, height: 5.4, radialSegments: 20, heightSegments: 5, openEnded: true },
        castShadow: false,
        receiveShadow: false,
        material: beamMat
      }) as unknown as AuraNodeBuilder<AuraSceneNode>
    )
  );

  return [fixtureNode, ...beams];
}

/** Shanghai Riverside ribbed steel shipping containers with corner castings & twin locking-bar doors (batched across placements). */
export function buildShanghaiContainerNodes(
  placements: readonly { readonly name: string; readonly position: AuraVec3; readonly yaw: number }[]
): AuraNodeBuilder<AuraSceneNode>[] {
  if (placements.length === 0) return [];
  const frameMat = material.brushedMetal({ color: "#8c98a6", roughness: 0.3, envMapIntensity: 1.35 });
  const tealMat = material.clearcoatPaint({ color: "#1a5e7a", roughness: 0.24, clearcoat: 0.76 });
  const crimsonMat = material.clearcoatPaint({ color: "#9e2b25", roughness: 0.24, clearcoat: 0.76 });

  const ribs: RawMesh[] = [place(box(5.2, 2.58, 2.42, 0.03), [0, 1.29, 0])];
  for (let rx = -2.2; rx <= 2.21; rx += 0.36) ribs.push(place(box(0.11, 2.36, 2.48, 0.01), [rx, 1.29, 0]));
  const bodyMesh = combineRaw(ribs);

  const hardware: RawMesh[] = [];
  for (const cx of [-2.56, 2.56]) {
    for (const cy of [0.1, 2.48]) {
      for (const cz of [-1.18, 1.18]) hardware.push(place(box(0.18, 0.18, 0.18, 0.015), [cx, cy, cz]));
    }
  }
  for (const dz of [-0.48, -0.16, 0.16, 0.48]) hardware.push(tube([[2.62, 0.18, dz], [2.62, 2.42, dz]], 0.022, 6));
  const hardwareMesh = combineRaw(hardware);

  const tealBodies: RawMesh[] = [];
  const crimsonBodies: RawMesh[] = [];
  const allHardware: RawMesh[] = [];
  placements.forEach((p, idx) => {
    const pos: V3 = [p.position[0], p.position[1], p.position[2]];
    const rot: V3 = [0, p.yaw, 0];
    (idx % 2 === 0 ? tealBodies : crimsonBodies).push(place(bodyMesh, pos, rot));
    allHardware.push(place(hardwareMesh, pos, rot));
  });

  const parts: { readonly mesh: RawMesh; readonly material: AuraMaterialSpec }[] = [
    { mesh: combineRaw(allHardware), material: frameMat }
  ];
  if (tealBodies.length > 0) parts.push({ mesh: combineRaw(tealBodies), material: tealMat });
  if (crimsonBodies.length > 0) parts.push({ mesh: combineRaw(crimsonBodies), material: crimsonMat });

  return [multiNode("shanghai-containers", parts, { castShadow: false, receiveShadow: true })];
}

/** Shanghai Riverside curved anodized neon streetlamps (`shanghai-neon-lamps`, batched across 6 poles). */
export function buildShanghaiNeonLampNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const poleMat = material.studioMetal({ color: "#222b38", roughness: 0.22, envMapIntensity: 1.4 });
  const cyanNeon = material.neon({ color: "#0b2434", emissive: "#39d7ff", emissiveIntensity: 3.2, practical: true });
  const magentaNeon = material.neon({ color: "#2b0d30", emissive: "#e26bff", emissiveIntensity: 3.0, practical: true });

  const poleCurve = catmullRomSpline3([[0, 0, 0], [0, 2.8, 0], [0, 4.15, 0.25], [0, 4.58, 0.88]], 6);
  const mast = combineRaw([
    latheMesh([[0, 0], [SHANGHAI_LAMP.baseR, 0], [0.16, 0.28], [0.09, SHANGHAI_LAMP.baseH], [0, SHANGHAI_LAMP.baseH]], 12),
    tube(poleCurve, SHANGHAI_LAMP.mastR, 10)
  ]);
  const blade = combineRaw([
    place(box(0.1, 0.06, 0.92, 0.012), [0, 4.52, 0.72], [0.18, 0, 0]),
    place(box(0.055, 1.45, 0.055, 0.008), [0, 3.15, 0.07])
  ]);

  const spots = SHANGHAI_LAMP_SPOTS;
  const allMasts: RawMesh[] = [];
  const cyanBlades: RawMesh[] = [];
  const magentaBlades: RawMesh[] = [];
  spots.forEach(([x, z], idx) => {
    const pos: V3 = [x, 0, z];
    const rot: V3 = [0, Math.atan2(-x, 4 - z), 0];
    allMasts.push(place(mast, pos, rot));
    (idx % 2 === 0 ? cyanBlades : magentaBlades).push(place(blade, pos, rot));
  });

  return [
    multiNode(
      "shanghai-neon-lamps",
      [
        { mesh: combineRaw(allMasts), material: poleMat },
        { mesh: combineRaw(cyanBlades), material: cyanNeon },
        { mesh: combineRaw(magentaBlades), material: magentaNeon }
      ],
      { castShadow: false, receiveShadow: true }
    )
  ];
}

/** Shanghai Pudong / Bund landmark towers & riverfront skyline (`skyline`, batched across shared materials). */
export function buildShanghaiBundSkylineNodes(includeTowers: boolean): AuraNodeBuilder<AuraSceneNode>[] {
  const towerGlass = material.physical({ color: "#122036", roughness: 0.14, metalness: 0.55, clearcoat: 0.85, clearcoatRoughness: 0.08 });
  const spireSteel = material.studioMetal({ color: "#aebed0", roughness: 0.22, envMapIntensity: 1.45 });
  const pearlMagenta = material.emissive({ color: "#321038", emissive: "#e26bff", emissiveIntensity: 2.1, practical: true });
  const crownCyan = material.emissive({ color: "#0c2838", emissive: "#39d7ff", emissiveIntensity: 1.9, practical: true });

  const allGlass: RawMesh[] = [];
  const allCyan: RawMesh[] = [];
  for (let i = -3; i <= 3; i++) {
    const bx = i * 4.2;
    const h = 14 + (Math.abs(i * 7 + 3) % 5) * 3.4;
    const zOff = -56 + (i % 2) * 1.4;
    allGlass.push(place(box(3.1, h, 3.2, 0.08), [bx, -0.5 + h * 0.5, zOff]));
    allCyan.push(place(box(2.55, 0.45, 3.3, 0.04), [bx, -0.5 + h - 0.55, zOff]));
  }

  const parts: { readonly mesh: RawMesh; readonly material: AuraMaterialSpec }[] = [];

  if (includeTowers) {
    const pearlStruts = place(
      combineRaw([
        ...[0, 1, 2].map((k) => {
          const a = (k / 3) * Math.PI * 2;
          return tube([[Math.cos(a) * 3.2, 0, Math.sin(a) * 3.2], [Math.cos(a) * 0.7, 9.5, Math.sin(a) * 0.7]], 0.28, 8);
        }),
        place(latticeTrussMesh({ span: [1.15, 22, 1.15], bays: 12, chordRadius: 0.08 }), [0, 18.5, 0]),
        tube([[0, 28, 0], [0, 34.5, 0]], 0.14, 8)
      ]),
      [26, 0, -18]
    );
    const pearlSpheres = place(
      combineRaw([
        place(latheMesh([[0, -2.6], [2.2, -1.5], [2.6, 0], [2.2, 1.5], [0, 2.6]], 20), [0, 11.2, 0]),
        place(latheMesh([[0, -1.7], [1.45, -1.0], [1.7, 0], [1.45, 1.0], [0, 1.7]], 18), [0, 24.4, 0])
      ]),
      [26, 0, -18]
    );

    const westCore = place(
      loftSuper([
        { y: 0, rx: 2.6, rz: 2.6, roundness: 0.15 },
        { y: 9, rx: 2.2, rz: 2.2, roundness: 0.2, twist: 0.22 },
        { y: 18, rx: 1.75, rz: 1.75, roundness: 0.25, twist: 0.48 },
        { y: 25.5, rx: 1.15, rz: 1.15, roundness: 0.3, twist: 0.72 }
      ], 16, true),
      [-26, 0, -14]
    );
    allGlass.push(westCore);
    for (const [idx, by] of [8.8, 17.8, 25.2].entries()) {
      allCyan.push(place(box(4.2 - idx * 0.9, 0.35, 4.2 - idx * 0.9, 0.04), [-26, by, -14], [0, idx * 0.24, 0]));
    }
    parts.push({ mesh: pearlStruts, material: spireSteel }, { mesh: pearlSpheres, material: pearlMagenta });
  }

  parts.unshift({ mesh: combineRaw(allGlass), material: towerGlass }, { mesh: combineRaw(allCyan), material: crownCyan });
  return [multiNode("skyline", parts, { castShadow: false, receiveShadow: false })];
}

/** Orbit Court station ring halo truss (`"orbit-halo"`). */
export function buildOrbitStationHaloNodes(): AuraNodeBuilder<AuraSceneNode>[] {
  const titaniumMat = material.studioMetal({ color: "#93a3ba", roughness: 0.22, envMapIntensity: 1.5 });
  const solarPanelMat = material.physical({ color: "#102544", roughness: 0.16, metalness: 0.65, clearcoat: 0.82 });
  const cyanStripMat = material.emissive({ color: "#0b1a2c", emissive: "#7dfcff", emissiveIntensity: 1.65, practical: true });

  const spokes: RawMesh[] = [
    tube(circleRingPts(0, 0, 0, 22.4, 28, "z"), 0.42, 10, false),
    tube(circleRingPts(0, 0, 0, 19.2, 28, "z"), 0.34, 10, false)
  ];
  const panels: RawMesh[] = [];
  const beacons: RawMesh[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    spokes.push(tube([[ca * 19.2, sa * 19.2, 0], [ca * 22.4, sa * 22.4, 0]], 0.2, 6));
    if (i % 3 === 0) panels.push(place(box(5.8, 2.2, 0.12, 0.03), [ca * 26.2, sa * 26.2, 0], [0, 0, a]));
    beacons.push(place(box(0.38, 0.38, 0.9, 0.04), [ca * 20.8, sa * 20.8, 0.48], [0, 0, a]));
  }

  return [
    multiNode(
      "orbit-halo",
      [
        { mesh: combineRaw(spokes), material: titaniumMat },
        { mesh: combineRaw(panels), material: solarPanelMat },
        { mesh: combineRaw(beacons), material: cyanStripMat }
      ],
      { position: [0, 14, -20], rotation: [0.38, 0, 0], castShadow: false, receiveShadow: false }
    )
  ];
}

/** Orbit Court hero Planet Earth (`"planet-earth"`) with `material.planet` ocean, continents & `material.atmosphere` limb shell. */
export function buildOrbitPlanetEarthNode(): AuraNodeBuilder<AuraSceneNode> {
  const oceanMat = material.planet("ice", { color: "#1d5fa8", roughness: 0.22, clearcoat: 1, envMapIntensity: 1.15 });
  const landMat = material.matteClay({ color: "#3d7a4c", roughness: 0.84 });
  const cloudMat = material.ceramic({ color: "#f2f7ff", roughness: 0.38, opacity: 0.42 });
  const atmoMat = material.atmosphere({ color: "#5cb8ff", emissive: "#4ca6ff", emissiveIntensity: 0.72, opacity: 0.26, practical: true });

  const R = 96;
  const oceanSphere = icosphereFacetMesh(R, 2, 0.002, 101);
  const landSphere = icosphereFacetMesh(R, 2, 0.005, 202);
  for (let i = 0; i < landSphere.positions.length; i += 3) {
    const px = landSphere.positions[i]!, py = landSphere.positions[i + 1]!, pz = landSphere.positions[i + 2]!;
    const len = Math.hypot(px, py, pz) || 1;
    const ux = px / len, uy = py / len, uz = pz / len;
    const n = fbm3(ux * 2.6 + 1.4, uy * 2.6 - 0.7, uz * 2.6 + 2.1, 4);
    const rr = n > 0.51 ? R * (1.008 + (n - 0.51) * 0.03) : R * 0.975;
    landSphere.positions[i] = ux * rr;
    landSphere.positions[i + 1] = uy * rr;
    landSphere.positions[i + 2] = uz * rr;
  }
  const atmoShell = icosphereFacetMesh(R * 1.055, 2, 0, 303);
  const cloudBands = place(tube(circleRingPts(0, R * 0.18, 0, R * 0.99, 32, "y"), 2.4, 8, false), undefined, [0.22, 0, -0.15]);

  return multiNode(
    "planet-earth",
    [
      { mesh: oceanSphere, material: oceanMat },
      { mesh: landSphere, material: landMat },
      { mesh: cloudBands, material: cloudMat },
      { mesh: atmoShell, material: atmoMat }
    ],
    { id: "planet-earth", position: [-60, 130, -300], castShadow: false, receiveShadow: false }
  );
}

/** 360° streetball perimeter enclosures per court (zero lollipop cylinder+sphere trees or raw horizon boxes). */
export function buildProceduralEnclosureNodes(courtId: CourtId): AuraNodeBuilder<AuraSceneNode>[] {
  const out: AuraNodeBuilder<AuraSceneNode>[] = [];

  if (courtId === "rucker") {
    const fenceMat = material.custom(dualChainLinkFenceSpec("#8a9199"));
    const steelMat = material.brushedMetal({ color: "#8a9199", roughness: 0.34 });
    const signFrameMat = material.studioMetal({ color: "#191e26", roughness: 0.28, envMapIntensity: 1.1 });
    const urbanSignMat = material.custom(dualUrbanCourtSignSpec("#ff8c24", "#39d7ff"));

    const fenceFrameParts: RawMesh[] = [
      tube([[-22.4, 4.1, -21.2], [22.4, 4.1, -21.2]], 0.055, 8),
      tube([[-22.4, 4.1, -21.2], [-22.4, 4.1, 21]], 0.055, 8),
      tube([[22.4, 4.1, -21.2], [22.4, 4.1, 21]], 0.055, 8)
    ];
    for (const x of [-21, -14, -7, 0, 7, 14, 21]) fenceFrameParts.push(tube([[x, 0, -21.2], [x, 4.15, -21.2]], 0.05, 8));
    for (const z of [-18, -10, -2, 6, 14, 21]) {
      fenceFrameParts.push(tube([[-22.4, 0, z], [-22.4, 4.15, z]], 0.05, 8));
      fenceFrameParts.push(tube([[22.4, 0, z], [22.4, 4.15, z]], 0.05, 8));
    }
    const fenceQuad = (w: number, h: number): RawMesh => ({
      positions: [-w / 2, -h / 2, 0, w / 2, -h / 2, 0, w / 2, h / 2, 0, -w / 2, h / 2, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]
    });
    const mergedFences = [
      place(fenceQuad(44.8, 4.1), [0, 2.05, -21.2]),
      place(fenceQuad(42.2, 4.1), [-22.4, 2.05, -0.1], [0, Math.PI / 2, 0]),
      place(fenceQuad(42.2, 4.1), [22.4, 2.05, -0.1], [0, -Math.PI / 2, 0])
    ];

    // Glowing urban Harlem streetball courtside LED signage boards mounted on the north fence flanking the backboard
    const signBrackets: RawMesh[] = [];
    const signFaces: RawMesh[] = [];
    for (const sx of [-11.5, 11.5] as const) {
      signBrackets.push(
        place(box(4.8, 1.34, 0.14, 0.02), [sx, 2.68, -21.02]),
        tube([[sx - 1.9, 1.95, -21.18], [sx - 1.9, 3.38, -21.18]], 0.036, 6),
        tube([[sx + 1.9, 1.95, -21.18], [sx + 1.9, 3.38, -21.18]], 0.036, 6)
      );
      signFaces.push(place(fenceQuad(4.56, 1.12), [sx, 2.68, -20.93]));
    }
    out.push(
      singleMeshNode("rucker-fences", mergedFences, fenceMat, { castShadow: false, receiveShadow: false }),
      singleMeshNode("rucker-fence-posts", fenceFrameParts, steelMat, { castShadow: false, receiveShadow: true }),
      singleMeshNode("rucker-sign-frames", signBrackets, signFrameMat, { castShadow: false, receiveShadow: true }),
      singleMeshNode("rucker-courtside-signs", signFaces, urbanSignMat, { castShadow: false, receiveShadow: false })
    );

    // Real botanical `world.tree` oaks & golden-hour Harlem maples (`built.materials.{bark,leaves}`, `castShadow: true`)
    const oakBuilt = world.tree({
      species: "oak",
      season: "summer",
      age: 1.12,
      wind: true,
      seed: 711,
      castShadow: true,
      materialOptions: {
        sunDirection: [0.36, 0.72, 0.59],
        sunColor: [1.18, 0.88, 0.58],
        skyColor: [0.38, 0.54, 0.86],
        windDirection: [0.78, 0.62],
        windStrength: 0.28,
        translucency: 0.68,
        mossStrength: 0.22,
        barkGrooveDepth: 1.05,
        castShadow: true
      }
    });
    const mapleBuilt = world.tree({
      species: "ash",
      season: "autumn",
      age: 1.06,
      wind: true,
      seed: 733,
      castShadow: true,
      materialOptions: {
        sunDirection: [0.36, 0.72, 0.59],
        // Half lit: the pale autumn crowns were the brightest large shape against the night sky.
        sunColor: [0.61, 0.43, 0.27],
        skyColor: [0.19, 0.27, 0.43],
        windDirection: [0.78, 0.62],
        windStrength: 0.32,
        translucency: 0.74,
        mossStrength: 0.16,
        barkGrooveDepth: 0.98,
        castShadow: true
      }
    });
    const toTreeGeom = (part: typeof oakBuilt.geometry.trunk) =>
      geometry.define({
        positions: part.positions,
        normals: part.normals,
        uvs: part.uvs,
        colors: part.colors,
        indices: part.indices
      });
    const oakTrunk = toTreeGeom(oakBuilt.geometry.trunk);
    const oakLeaves = toTreeGeom(oakBuilt.geometry.leaves);
    const mapleTrunk = toTreeGeom(mapleBuilt.geometry.trunk);
    const mapleLeaves = toTreeGeom(mapleBuilt.geometry.leaves);

    const oakSpots: readonly [number, number, number][] = [
      [-28, -26, 1.38], [16, -30, 1.44], [-31, -6, 1.42], [29, 19, 1.38]
    ];
    const mapleSpots: readonly [number, number, number][] = [
      [-16, -30, 1.46], [28, -25, 1.34], [31, -5, 1.36], [-29, 18, 1.34]
    ];
    const packTreeTransforms = (spots: readonly [number, number, number][], salt: number): AuraTransformSpec[] =>
      spots.map(([tx, tz, sc], idx) => ({
        position: [tx, -0.08, tz] as const,
        rotation: [0, hash01(idx * 17 + salt) * Math.PI * 2, 0] as const,
        scale: [sc, sc, sc] as const
      }));
    const oakTf = packTreeTransforms(oakSpots, 11);
    const mapleTf = packTreeTransforms(mapleSpots, 29);

    out.push(
      instances.custom(oakTrunk, {
        name: "rucker-trees-oak-trunk",
        transforms: oakTf,
        material: oakBuilt.materials.bark,
        castShadow: true,
        receiveShadow: true
      }) as unknown as AuraNodeBuilder<AuraSceneNode>,
      instances.custom(oakLeaves, {
        name: "rucker-trees-oak-leaves",
        transforms: oakTf,
        material: oakBuilt.materials.leaves,
        castShadow: true,
        receiveShadow: true
      }) as unknown as AuraNodeBuilder<AuraSceneNode>,
      instances.custom(mapleTrunk, {
        name: "rucker-trees-maple-trunk",
        transforms: mapleTf,
        material: mapleBuilt.materials.bark,
        castShadow: true,
        receiveShadow: true
      }) as unknown as AuraNodeBuilder<AuraSceneNode>,
      instances.custom(mapleLeaves, {
        name: "rucker-trees-maple-leaves",
        transforms: mapleTf,
        material: mapleBuilt.materials.leaves,
        castShadow: true,
        receiveShadow: true
      }) as unknown as AuraNodeBuilder<AuraSceneNode>
    );
    return out;
  }

  if (courtId === "venice") {
    const wallMat = material.ceramic({ color: "#dad0ba", roughness: 0.78, clearcoat: 0.08 });
    const bluffMat = material.matteClay({ color: "#786256", roughness: 0.94 });
    const seawall = [
      place(box(86, 0.74, 0.56, 0.05), [0, 0.37, -16.4]),
      place(box(86.3, 0.12, 0.72, 0.03), [0, 0.78, -16.4]),
      place(box(0.48, 0.68, 40, 0.04), [-26, 0.34, 4]),
      place(box(0.48, 0.68, 40, 0.04), [26, 0.34, 4])
    ];
    const cliffs = [
      place(stratifiedCliffMesh({ radiusX: 28, radiusZ: 11, height: 11.5, terraces: 5, seed: 11 }), [-68, 0, -86], [0, 0.25, 0]),
      place(stratifiedCliffMesh({ radiusX: 25, radiusZ: 10, height: 9.2, terraces: 4, seed: 29 }), [74, 0, -92], [0, -0.2, 0])
    ];
    out.push(
      singleMeshNode("venice-boardwalk-wall", seawall, wallMat),
      singleMeshNode("venice-coastal-horizon", cliffs, bluffMat)
    );
    return out;
  }

  if (courtId === "athens") {
    const stuccoMat = material.ceramic({ color: "#eee8dc", roughness: 0.8, clearcoat: 0.06 });
    const copingMat = material.lacquer({ color: "#b66543", roughness: 0.38 });
    const walls = [
      place(box(45, 1.14, 0.48, 0.04), [0, 0.57, -21.5]),
      place(box(0.48, 1.14, 48, 0.04), [-22.5, 0.57, 2.5]),
      place(box(0.48, 1.14, 48, 0.04), [22.5, 0.57, 2.5]),
      place(box(45, 1.14, 0.48, 0.04), [0, 0.57, 26.5])
    ];
    const coping = [
      place(box(45.3, 0.12, 0.64, 0.03), [0, 1.19, -21.5]),
      place(box(0.64, 0.12, 48.3, 0.03), [-22.5, 1.19, 2.5]),
      place(box(0.64, 0.12, 48.3, 0.03), [22.5, 1.19, 2.5]),
      place(box(45.3, 0.12, 0.64, 0.03), [0, 1.19, 26.5])
    ];
    out.push(
      singleMeshNode("athens-parapet-walls", walls, stuccoMat, { castShadow: false, receiveShadow: true }),
      singleMeshNode("athens-parapet-coping", coping, copingMat)
    );
    return out;
  }

  if (courtId === "manila") {
    const colSteel = material.brushedMetal({ color: "#5e656d", roughness: 0.38 });
    const houseWall = material.matteClay({ color: "#3d332a", roughness: 0.88 });
    const houseRoof = material.studioMetal({ color: "#5c3f31", roughness: 0.52 });

    const cols: RawMesh[] = [];
    for (const x of [-16.2, 16.2]) {
      for (const z of [-13, -1, 10, 20]) {
        cols.push(
          place(box(0.64, 0.22, 0.64, 0.02), [x, 0.11, z]),
          place(latticeTrussMesh({ span: [0.36, 9.0, 0.36], bays: 9, chordRadius: 0.022 }), [x, 4.6, z])
        );
      }
    }
    const houses: RawMesh[] = [];
    const roofs: RawMesh[] = [];
    const gableUnit = extrudePolygonMesh([[-6.8, 0], [6.8, 0], [7.3, 0.3], [0, 2.3], [-7.3, 0.3]], 11.4);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const r = 52 + (i % 3) * 6;
      const h = 7.5 + (i % 4) * 2.8;
      const px = Math.sin(a) * r, pz = 4 + Math.cos(a) * r;
      houses.push(place(box(12.8, h, 10.6, 0.08), [px, h * 0.5, pz], [0, a, 0]));
      roofs.push(place(gableUnit, [px, h, pz], [0, a, 0]));
    }
    out.push(
      singleMeshNode("manila-canopy-columns", cols, colSteel, { castShadow: false }),
      singleMeshNode("manila-alley-blocks", houses, houseWall),
      singleMeshNode("manila-gable-roofs", roofs, houseRoof)
    );
    return out;
  }

  if (courtId === "shanghai") {
    const fenceMat = material.custom(dualChainLinkFenceSpec("#6e849c"));
    const railMetal = material.brushedMetal({ color: "#93a8c0", roughness: 0.24, envMapIntensity: 1.4 });
    const towerMat = material.physical({ color: "#121c30", roughness: 0.2, metalness: 0.5, clearcoat: 0.78 });
    const neonMat = material.emissive({ color: "#10283b", emissive: "#39d7ff", emissiveIntensity: 1.4, practical: true });

    const rails: RawMesh[] = [
      tube([[-28, 1.08, 13.6], [28, 1.08, 13.6]], 0.048, 8),
      tube([[-28, 0.58, 13.6], [28, 0.58, 13.6]], 0.032, 6)
    ];
    for (let x = -28; x <= 28; x += 4) rails.push(tube([[x, 0, 13.6], [x, 1.12, 13.6]], 0.045, 8));

    const skyTowers: RawMesh[] = [];
    const skyCrowns: RawMesh[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = 84 + (i % 4) * 7;
      const h = 24 + (i % 5) * 8.5;
      const w = 10 + (i % 3) * 2.6;
      const px = Math.sin(a) * r, pz = 4 + Math.cos(a) * r;
      const shaft = loftSuper([
        { y: 0, rx: w * 0.5, rz: w * 0.5, roundness: 0.14 },
        { y: h * 0.72, rx: w * 0.46, rz: w * 0.46, roundness: 0.18, twist: (i % 2) * 0.22 },
        { y: h, rx: w * 0.36, rz: w * 0.36, roundness: 0.24, twist: (i % 2) * 0.38 }
      ], 12, true);
      skyTowers.push(place(shaft, [px, 0, pz], [0, a, 0]));
      skyCrowns.push(place(box(w * 0.76, 0.5, w * 0.76, 0.05), [px, h - 0.8, pz], [0, a, 0]));
    }

    out.push(
      primitives.plane({ name: "shanghai-fence-north", size: [36, 1, 3.8], castShadow: false, material: fenceMat } as any).position(0, 1.9, -20.2).rotate(Math.PI / 2, 0, 0) as unknown as AuraNodeBuilder<AuraSceneNode>,
      singleMeshNode("shanghai-river-rail", rails, railMetal, { castShadow: false, receiveShadow: true }),
      singleMeshNode("shanghai-horizon-towers", skyTowers, towerMat, { castShadow: false, receiveShadow: false }),
      singleMeshNode("shanghai-tower-crowns", skyCrowns, neonMat, { castShadow: false, receiveShadow: false })
    );
    return out;
  }

  // Orbit Court: machined station deck perimeter stanchions, continuous safety ring & cyan beacons at r = 29.2 m
  const stanchionMetal = material.studioMetal({ color: "#8090ab", roughness: 0.24, envMapIntensity: 1.45 });
  const beaconMat = material.emissive({ color: "#0b1c2c", emissive: "#7dfcff", emissiveIntensity: 1.55, practical: true });
  const stanchions: RawMesh[] = [
    tube(circleRingPts(0, 1.04, 4, 29.2, 48, "y"), 0.048, 8, false),
    tube(circleRingPts(0, 0.54, 4, 29.2, 48, "y"), 0.032, 6, false)
  ];
  const beacons: RawMesh[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const px = Math.sin(a) * 29.2, pz = 4 + Math.cos(a) * 29.2;
    stanchions.push(
      place(
        loftSuper([
          { y: 0, rx: 0.14, rz: 0.18, roundness: 0.25 },
          { y: 1.14, rx: 0.09, rz: 0.13, roundness: 0.35 }
        ], 8, true),
        [px, 0, pz],
        [0, a, 0]
      )
    );
    beacons.push(place(box(0.2, 0.08, 0.24, 0.02), [px, 1.18, pz], [0, a, 0]));
  }
  out.push(
    singleMeshNode("orbit-deck-stanchions", stanchions, stanchionMetal),
    singleMeshNode("orbit-deck-beacons", beacons, beaconMat)
  );
  return out;
}

/** Multi-tier open-frame bleachers with galvanized steel stringers, footboards, contoured seat planks & handrails. */
export function buildProceduralBleacherNodes(
  stands: readonly (readonly [number, number, number])[],
  rows: number,
  colors: { readonly color: AuraColor; readonly seat: AuraColor }
): AuraNodeBuilder<AuraSceneNode>[] {
  const steelMat = material.brushedMetal({ color: colors.color, roughness: 0.36, envMapIntensity: 1.25 });
  const seatMat = material.lacquer({ color: colors.seat, roughness: 0.3 });

  const allSteel: RawMesh[] = [];
  const allSeats: RawMesh[] = [];

  for (const [x, z, yaw] of stands) {
    const localSteel: RawMesh[] = [];
    const localSeats: RawMesh[] = [];
    const backD = (rows - 1) * 0.8 + 0.38;
    const topH = rows * 0.45;
    for (const sx of [-4.6, -1.55, 1.55, 4.6]) {
      localSteel.push(tube([[sx, 0, -0.25], [sx, 0, -backD], [sx, topH, -backD], [sx, 0.35, -0.25]], 0.042, 6));
    }
    for (const sx of [-4.85, 4.85]) {
      localSteel.push(tube([[sx, 0.45, -0.15], [sx, 1.15, -0.15], [sx, topH + 0.72, -backD], [sx, topH, -backD]], 0.034, 6));
    }
    for (let r = 0; r < rows; r++) {
      const h = 0.45 * (r + 1);
      const d = -0.8 * r;
      localSteel.push(place(box(9.8, 0.055, 0.42, 0.01), [0, h - 0.22, d + 0.2]));
      localSteel.push(place(box(9.7, 0.07, 0.08, 0.01), [0, h - 0.02, d - 0.12]));
      localSeats.push(place(box(9.65, 0.08, 0.35, 0.018), [0, h + 0.04, d - 0.12]));
    }
    allSteel.push(place(combineRaw(localSteel), [x, 0, z], [0, yaw, 0]));
    allSeats.push(place(combineRaw(localSeats), [x, 0, z], [0, yaw, 0]));
  }

  return [
    singleMeshNode("bleacher-risers", allSteel, steelMat, { castShadow: false, receiveShadow: true }),
    singleMeshNode("bleacher-planks", allSeats, seatMat, { castShadow: false, receiveShadow: true })
  ];
}

// Re-export `buildGroupedGeometrySpec` so procedural tests or callers can inspect grouped specs directly if needed.
export { buildGroupedGeometrySpec };

/* -------------------------------------------------------------------------- */
/* 4. Articulated Streetball Athlete Rig & Seated Courtside Fan Rig           */
/* -------------------------------------------------------------------------- */

export const HOOPS_GUARD_HEIGHT = 1.92;
export const HOOPS_BIG_HEIGHT = 1.99;

export const HOOPS_ATHLETE_JOINT_SUFFIXES = [
  "hips",
  "spine",
  "chest",
  "head",
  "arm-l",
  "forearm-l",
  "arm-r",
  "forearm-r",
  "leg-l",
  "calf-l",
  "shoe-l",
  "leg-r",
  "calf-r",
  "shoe-r"
] as const;

export type HoopsAthleteJointSuffix = (typeof HOOPS_ATHLETE_JOINT_SUFFIXES)[number];

export interface HoopsAthleteRigOptions {
  readonly kit: {
    readonly jersey: string;
    readonly shorts: string;
    readonly socks?: string;
    readonly trim?: string;
    readonly skin?: string;
    readonly shoe?: string;
  };
  readonly big?: boolean;
  readonly lookOriginal?: boolean;
  readonly position?: AuraVec3;
  readonly runtimeFactory?: (nodeId: string) => unknown;
}

const HOOPS_SKIN_PALETTE: readonly AuraColor[] = [
  "#8d5534",
  "#b6774d",
  "#6b3d24",
  "#d89c70",
  "#522e1b"
];

const HOOPS_HAIR_PALETTE: readonly string[] = [
  "#1a1512",
  "#141110",
  "#2a1d17",
  "#3d291e"
];

const HOOPS_IRIS_PALETTE: readonly string[] = [
  "#2a1d17",
  "#3b281c",
  "#23395d",
  "#1e293b"
];

function athleteSeedFromId(id = "p0"): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  }
  return h;
}

function attachRt<T extends AuraNodeBuilder<AuraSceneNode>>(
  node: T,
  nodeId: string,
  runtimeFactory?: (id: string) => unknown
): T {
  if (!runtimeFactory) return node;
  return (node as unknown as { runtime(ext: unknown): T }).runtime(runtimeFactory(nodeId));
}

interface LimbKeyStation {
  readonly pos: V3;
  readonly rx: number;
  readonly rz: number;
  readonly zOffset?: number;
}

/** Smoothly resamples anatomical key stations to `count` (18-24) stations for `sculptAnatomicalLimbMesh`. */
function resampleAnatomicalStations(keys: readonly LimbKeyStation[], count = 20): LimbKeyStation[] {
  if (keys.length < 2) return [...keys];
  const n = Math.max(18, count);
  const out: LimbKeyStation[] = [];
  const segCount = keys.length - 1;
  const catmull1D = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (
      2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3
    );
  };
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * segCount;
    const idx = Math.min(segCount - 1, Math.floor(u));
    const lt = u - idx;
    const k0 = keys[Math.max(0, idx - 1)]!;
    const k1 = keys[idx]!;
    const k2 = keys[Math.min(segCount, idx + 1)]!;
    const k3 = keys[Math.min(segCount, idx + 2)]!;
    out.push({
      pos: [
        catmull1D(k0.pos[0], k1.pos[0], k2.pos[0], k3.pos[0], lt),
        catmull1D(k0.pos[1], k1.pos[1], k2.pos[1], k3.pos[1], lt),
        catmull1D(k0.pos[2], k1.pos[2], k2.pos[2], k3.pos[2], lt)
      ],
      rx: Math.max(0.004, catmull1D(k0.rx, k1.rx, k2.rx, k3.rx, lt)),
      rz: Math.max(0.004, catmull1D(k0.rz, k1.rz, k2.rz, k3.rz, lt)),
      zOffset: catmull1D(k0.zOffset ?? 0, k1.zOffset ?? 0, k2.zOffset ?? 0, k3.zOffset ?? 0, lt)
    });
  }
  return out;
}

interface OffsetSuperSection {
  readonly y: number;
  readonly rx: number;
  readonly rz: number;
  readonly cx?: number;
  readonly cz?: number;
  readonly roundness?: number;
}

/** Lofts a resampled 18-24 station superellipse garment/anatomical hull with smooth axial curvature. */
function loftResampledSuper(
  keys: readonly OffsetSuperSection[],
  stationCount = 20,
  ringSegs = 18,
  capEnds = true
): RawMesh {
  const n = Math.max(2, stationCount);
  const segCount = keys.length - 1;
  const catmull1D = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (
      2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3
    );
  };
  const rings: V3[][] = [];
  for (let s = 0; s < n; s++) {
    const u = (s / (n - 1)) * segCount;
    const idx = Math.min(segCount - 1, Math.floor(u));
    const lt = u - idx;
    const k0 = keys[Math.max(0, idx - 1)]!;
    const k1 = keys[idx]!;
    const k2 = keys[Math.min(segCount, idx + 1)]!;
    const k3 = keys[Math.min(segCount, idx + 2)]!;
    const y = catmull1D(k0.y, k1.y, k2.y, k3.y, lt);
    const rx = Math.max(0.003, catmull1D(k0.rx, k1.rx, k2.rx, k3.rx, lt));
    const rz = Math.max(0.003, catmull1D(k0.rz, k1.rz, k2.rz, k3.rz, lt));
    const cx = catmull1D(k0.cx ?? 0, k1.cx ?? 0, k2.cx ?? 0, k3.cx ?? 0, lt);
    const cz = catmull1D(k0.cz ?? 0, k1.cz ?? 0, k2.cz ?? 0, k3.cz ?? 0, lt);
    const round = catmull1D(k0.roundness ?? 0.65, k1.roundness ?? 0.65, k2.roundness ?? 0.65, k3.roundness ?? 0.65, lt);
    const exp = Math.max(0.32, Math.min(1.85, 2 - round * 1.1));
    const ring: V3[] = [];
    for (let i = 0; i < ringSegs; i++) {
      const a = (i / ringSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const lx = Math.sign(ca) * Math.pow(Math.abs(ca), exp) * rx;
      const lz = Math.sign(sa) * Math.pow(Math.abs(sa), exp) * rz;
      ring.push([cx + lx, y, cz + lz]);
    }
    rings.push(ring);
  }
  return loftSectionsMesh(rings, capEnds, false);
}

/** Builds proud 7-segment style tackle-twill jersey digit bars conformed slightly to chest/back curvature. */
function buildJerseyNumberMesh(seed: number, ws: number, hs: number, yCenter: number, zSurface: number, front: boolean): RawMesh {
  const digitPairs: readonly [number, number][] = [
    [2, 3],
    [0, 1],
    [1, 1],
    [3, 4],
    [0, 7]
  ];
  const [dL, dR] = digitPairs[seed % digitPairs.length]!;
  const segMap: Record<number, readonly number[]> = {
    0: [0, 1, 2, 4, 5, 6],
    1: [2, 5],
    2: [0, 2, 3, 4, 6],
    3: [0, 2, 3, 5, 6],
    4: [1, 2, 3, 5],
    7: [0, 2, 5]
  };
  const scale = front ? 1.0 : 1.12;
  const dw = 0.036 * ws * scale;
  const dh = 0.088 * hs * scale;
  const thick = 0.011 * ws;
  const depth = 0.008 * ws;
  const zSign = front ? 1 : -1;
  const parts: RawMesh[] = [];
  const addDigit = (digit: number, xOff: number): void => {
    const segs = segMap[digit] ?? [2, 5];
    const zAtX = zSurface + zSign * (0.005 * ws - (xOff * xOff) / Math.max(0.05, 0.36 * ws));
    const yaw = front ? -xOff * 1.15 : xOff * 1.15;
    for (const s of segs) {
      if (s === 0) parts.push(place(box(dw, thick, depth, 0.002), [xOff, yCenter + dh * 0.44, zAtX], [0, yaw, 0]));
      else if (s === 3) parts.push(place(box(dw, thick, depth, 0.002), [xOff, yCenter, zAtX], [0, yaw, 0]));
      else if (s === 6) parts.push(place(box(dw, thick, depth, 0.002), [xOff, yCenter - dh * 0.44, zAtX], [0, yaw, 0]));
      else if (s === 1) parts.push(place(box(thick, dh * 0.48, depth, 0.002), [xOff - dw * 0.38, yCenter + dh * 0.22, zAtX], [0, yaw, 0]));
      else if (s === 2) parts.push(place(box(thick, dh * 0.48, depth, 0.002), [xOff + dw * 0.38, yCenter + dh * 0.22, zAtX], [0, yaw, 0]));
      else if (s === 4) parts.push(place(box(thick, dh * 0.48, depth, 0.002), [xOff - dw * 0.38, yCenter - dh * 0.22, zAtX], [0, yaw, 0]));
      else if (s === 5) parts.push(place(box(thick, dh * 0.48, depth, 0.002), [xOff + dw * 0.38, yCenter - dh * 0.22, zAtX], [0, yaw, 0]));
    }
  };
  addDigit(dL, -0.028 * ws * scale);
  addDigit(dR, 0.028 * ws * scale);
  return combineRaw(parts);
}

function buildHoopsHairMesh(style: number, hs: number, seed: number): RawMesh {
  if (style === 0) {
    // Textured high-top sponge-curl taper fade (`taubinSmoothMesh` velvet fade + `sculptCurvedHairLockMesh` coiled top locks)
    const crown = taubinSmoothMesh(
      subdivideSmoothMesh(
        loftResampledSuper(
          [
            { y: 0.140 * hs, rx: 0.088 * hs, rz: 0.098 * hs, cz: -0.004 * hs, roundness: 0.72 },
            { y: 0.184 * hs, rx: 0.094 * hs, rz: 0.104 * hs, cz: -0.002 * hs, roundness: 0.62 },
            { y: 0.232 * hs, rx: 0.097 * hs, rz: 0.106 * hs, cz: 0.002 * hs, roundness: 0.52 },
            { y: 0.262 * hs, rx: 0.084 * hs, rz: 0.092 * hs, cz: 0.002 * hs, roundness: 0.50 }
          ],
          20,
          18,
          true
        ),
        1,
        0.46
      ),
      4
    );
    const curlLocks: RawMesh[] = [];
    for (let cx = -1; cx <= 1; cx++) {
      for (let cz = -1; cz <= 1; cz++) {
        const jx = (hash01(seed + cx * 7 + cz * 13) - 0.5) * 0.010 * hs;
        const jz = (hash01(seed + cx * 19 + cz * 29) - 0.5) * 0.010 * hs;
        const bx = cx * 0.036 * hs + jx;
        const bz = (cz * 0.038 + 0.002) * hs + jz;
        curlLocks.push(
          sculptCurvedHairLockMesh({
            root: [bx * 0.88, 0.244 * hs, bz * 0.88],
            mid: [bx * 1.04, 0.272 * hs, bz * 1.04 + 0.006 * hs],
            tip: [bx * 1.12, 0.258 * hs, bz * 1.10 - 0.008 * hs],
            width: 0.030 * hs,
            thickness: 0.022 * hs,
            segments: 8,
            radialSegments: 8
          })
        );
      }
    }
    return combineRaw([crown, ...curlLocks]);
  }
  if (style === 1) {
    // Sculpted 7-row contoured cornrow braids (`sculptCurvedHairLockMesh` crescent locks hugging `taubinSmoothMesh` faded scalp)
    const rows: RawMesh[] = [];
    for (let r = -3; r <= 3; r++) {
      const bx = r * 0.022 * hs;
      const archDrop = (r * r) * 0.0026 * hs;
      rows.push(
        sculptCurvedHairLockMesh({
          root: [bx * 0.90, (0.196 - archDrop) * hs, 0.074 * hs],
          mid: [bx * 1.02, (0.240 - archDrop) * hs, -0.008 * hs],
          tip: [bx * 0.80, (0.104 - archDrop * 0.4) * hs, -0.098 * hs],
          width: 0.021 * hs,
          thickness: 0.016 * hs,
          segments: 12,
          radialSegments: 8
        })
      );
    }
    const baseCap = taubinSmoothMesh(
      subdivideSmoothMesh(
        loftResampledSuper(
          [
            { y: 0.128 * hs, rx: 0.086 * hs, rz: 0.095 * hs, cz: -0.008 * hs, roundness: 0.78 },
            { y: 0.172 * hs, rx: 0.090 * hs, rz: 0.100 * hs, cz: -0.004 * hs, roundness: 0.78 },
            { y: 0.214 * hs, rx: 0.078 * hs, rz: 0.088 * hs, cz: -0.004 * hs, roundness: 0.84 },
            { y: 0.232 * hs, rx: 0.042 * hs, rz: 0.050 * hs, cz: -0.004 * hs, roundness: 0.90 }
          ],
          14,
          16,
          true
        ),
        1,
        0.48
      ),
      4
    );
    return combineRaw([baseCap, ...rows]);
  }
  if (style === 2) {
    // Voluminous sculpted streetball afro taper (smooth noise-free SDF crown + peripheral `sculptCurvedHairLockMesh` curl tufts)
    const afroCrown = memoizeRawMesh(`hoops:hairAfro:${hs.toFixed(3)}`, () =>
      sculptOrganicSdfMesh({
        boundsMin: [-0.145 * hs, 0.085 * hs, -0.150 * hs],
        boundsMax: [0.145 * hs, 0.315 * hs, 0.135 * hs],
        resolution: [20, 20, 20],
        taubinIterations: 7,
        projectToIso: 0.94,
        evaluate: (x, y, z) => {
          const p: V3 = [x, y, z];
          const outer = sdfEllipsoid(p, [0, 0.204 * hs, -0.010 * hs], [0.114 * hs, 0.098 * hs, 0.118 * hs]);
          const faceCut = sdfEllipsoid(p, [0, 0.112 * hs, 0.048 * hs], [0.096 * hs, 0.095 * hs, 0.092 * hs]);
          return sdfSmoothSubtract(outer, faceCut, 0.024 * hs);
        }
      })
    );
    const crownTufts: RawMesh[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      crownTufts.push(
        sculptCurvedHairLockMesh({
          root: [ca * 0.052 * hs, 0.236 * hs, sa * 0.056 * hs - 0.010 * hs],
          mid: [ca * 0.088 * hs, 0.258 * hs, sa * 0.092 * hs - 0.010 * hs],
          tip: [ca * 0.104 * hs, 0.218 * hs, sa * 0.108 * hs - 0.012 * hs],
          width: 0.034 * hs,
          thickness: 0.024 * hs,
          segments: 8,
          radialSegments: 8
        })
      );
    }
    return combineRaw([afroCrown, ...crownTufts]);
  }
  if (style === 3) {
    // Sculpted twist locs / dreadlocks (`sculptCurvedHairLockMesh` cascading around smooth cranial cap)
    const baseCap = place(
      icosphereSmoothMesh(0.091 * hs, 2, 0, seed + 23),
      [0, 0.176 * hs, -0.006 * hs],
      [0, 0, 0],
      [0.98, 0.82, 1.04]
    );
    const locs: RawMesh[] = [];
    const locCount = 14;
    for (let i = 0; i < locCount; i++) {
      // Cover sides and back (-0.74 * pi .. +0.74 * pi from -Z back) so face stays completely clear!
      const u = i / (locCount - 1) - 0.5;
      const ang = Math.PI + u * Math.PI * 1.48;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const drop = (i % 2 === 0 ? 0.082 : 0.094) * hs;
      locs.push(
        sculptCurvedHairLockMesh({
          root: [sx * 0.044 * hs, 0.236 * hs, cz * 0.048 * hs],
          mid: [sx * 0.094 * hs, 0.186 * hs, cz * 0.098 * hs - 0.004 * hs],
          tip: [sx * 0.100 * hs, drop, cz * 0.104 * hs - 0.014 * hs],
          width: 0.026 * hs,
          thickness: 0.020 * hs,
          segments: 10,
          radialSegments: 8
        })
      );
    }
    return combineRaw([baseCap, ...locs]);
  }
  // Style 4: Crisp 18-station low wave taper fade (`taubinSmoothMesh`) + sculpted swept top wave locks (`sculptCurvedHairLockMesh`)
  const fadeCap = taubinSmoothMesh(
    subdivideSmoothMesh(
      loftResampledSuper(
        [
          { y: 0.136 * hs, rx: 0.087 * hs, rz: 0.097 * hs, cz: -0.004 * hs, roundness: 0.78 },
          { y: 0.176 * hs, rx: 0.091 * hs, rz: 0.102 * hs, cz: 0.001 * hs, roundness: 0.76 },
          { y: 0.214 * hs, rx: 0.082 * hs, rz: 0.092 * hs, cz: -0.002 * hs, roundness: 0.82 },
          { y: 0.236 * hs, rx: 0.052 * hs, rz: 0.060 * hs, cz: -0.004 * hs, roundness: 0.88 }
        ],
        18,
        18,
        true
      ),
      1,
      0.48
    ),
    4
  );
  const waveLocks = [-0.032, 0, 0.032].map((lx, idx) =>
    sculptCurvedHairLockMesh({
      root: [lx * hs - 0.012 * hs, 0.224 * hs, -0.042 * hs],
      mid: [lx * hs + 0.006 * hs, (0.244 - Math.abs(idx - 1) * 0.004) * hs, 0.016 * hs],
      tip: [lx * hs + 0.018 * hs, 0.214 * hs, 0.072 * hs],
      width: 0.032 * hs,
      thickness: 0.014 * hs,
      segments: 9,
      radialSegments: 8
    })
  );
  return combineRaw([fadeCap, ...waveLocks]);
}

interface HighTopSneakerParts {
  readonly upperBody: RawMesh;
  readonly overlayTrim: RawMesh;
  readonly midsole: RawMesh;
  readonly outsole: RawMesh;
  readonly lacesAndTongue: RawMesh;
}

function buildHighTopSneakerParts(hs: number, ws: number, yOffset: number): HighTopSneakerParts {
  // Ground plane is at exact yOffset - 0.06 * hs so when yOffset = -shinLen, sole bottom sits at y = 0.000 in actor space!
  const yFloor = yOffset - 0.06 * hs;
  const key = `${hs.toFixed(3)}:${ws.toFixed(3)}:${yFloor.toFixed(4)}`;

  const outsole = memoizeRawMesh(`hoops:shoeOutsole:${key}`, () =>
    sculptOrganicSdfMesh({
      boundsMin: [-0.072 * ws, yFloor - 0.008 * hs, -0.108 * hs],
      boundsMax: [0.072 * ws, yFloor + 0.034 * hs, 0.205 * hs],
      resolution: [18, 12, 26],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const p: V3 = [x, y, z];
        const heelPod = sdfEllipsoid(p, [0, yFloor + 0.009 * hs, -0.036 * hs], [0.056 * ws, 0.013 * hs, 0.062 * hs]);
        const forefootPod = sdfEllipsoid(p, [0, yFloor + 0.009 * hs, 0.092 * hs], [0.060 * ws, 0.013 * hs, 0.094 * hs]);
        const toeGuard = sdfEllipsoid(p, [0, yFloor + 0.018 * hs, 0.174 * hs], [0.044 * ws, 0.014 * hs, 0.024 * hs]);
        const archCutL = sdfEllipsoid(p, [-0.062 * ws, yFloor + 0.006 * hs, 0.018 * hs], [0.018 * ws, 0.014 * hs, 0.038 * hs]);
        const archCutR = sdfEllipsoid(p, [0.062 * ws, yFloor + 0.006 * hs, 0.018 * hs], [0.018 * ws, 0.014 * hs, 0.038 * hs]);
        let d = sdfSmoothUnion(heelPod, forefootPod, 0.024 * hs);
        d = sdfSmoothUnion(d, toeGuard, 0.014 * hs);
        d = sdfSmoothSubtract(d, archCutL, 0.010 * hs);
        d = sdfSmoothSubtract(d, archCutR, 0.010 * hs);
        return smaxPoly(d, yFloor - y, 0.003 * hs);
      }
    })
  );

  const midsole = memoizeRawMesh(`hoops:shoeMidsole:${key}`, () =>
    sculptOrganicSdfMesh({
      boundsMin: [-0.070 * ws, yFloor + 0.006 * hs, -0.105 * hs],
      boundsMax: [0.070 * ws, yFloor + 0.054 * hs, 0.198 * hs],
      resolution: [18, 14, 26],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const p: V3 = [x, y, z];
        const heelAir = sdfEllipsoid(p, [0, yFloor + 0.028 * hs, -0.036 * hs], [0.055 * ws, 0.020 * hs, 0.060 * hs]);
        const foreWedge = sdfEllipsoid(p, [0, yFloor + 0.023 * hs, 0.088 * hs], [0.057 * ws, 0.015 * hs, 0.090 * hs]);
        let d = sdfSmoothUnion(heelAir, foreWedge, 0.026 * hs);
        return smaxPoly(d, yFloor + 0.011 * hs - y, 0.004 * hs);
      }
    })
  );

  const upperBody = memoizeRawMesh(`hoops:shoeUpper:${key}`, () =>
    sculptOrganicSdfMesh({
      boundsMin: [-0.068 * ws, yFloor + 0.024 * hs, -0.102 * hs],
      boundsMax: [0.068 * ws, yFloor + 0.148 * hs, 0.192 * hs],
      resolution: [20, 22, 26],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const p: V3 = [x, y, z];
        const toeBox = sdfEllipsoid(p, [0, yFloor + 0.044 * hs, 0.108 * hs], [0.053 * ws, 0.024 * hs, 0.068 * hs]);
        const vamp = sdfEllipsoid(p, [0, yFloor + 0.058 * hs, 0.038 * hs], [0.052 * ws, 0.034 * hs, 0.084 * hs]);
        const ankleShaft = sdfTaperedCapsule(
          p,
          [0, yFloor + 0.058 * hs, -0.006 * hs],
          [0, yFloor + 0.124 * hs, -0.006 * hs],
          0.050 * ws,
          0.046 * ws
        );
        const collarCuff = sdfEllipsoid(p, [0, yFloor + 0.126 * hs, -0.006 * hs], [0.049 * ws, 0.016 * hs, 0.054 * hs]);
        const throatOpening = sdfEllipsoid(p, [0, yFloor + 0.138 * hs, -0.004 * hs], [0.035 * ws, 0.020 * hs, 0.038 * hs]);
        let d = sdfSmoothUnion(toeBox, vamp, 0.022 * hs);
        d = sdfSmoothUnion(d, ankleShaft, 0.026 * hs);
        d = sdfSmoothUnion(d, collarCuff, 0.016 * hs);
        d = sdfSmoothSubtract(d, throatOpening, 0.012 * hs);
        return smaxPoly(d, yFloor + 0.030 * hs - y, 0.004 * hs);
      }
    })
  );

  // Smooth curved basketball tongue + 4 swept speed-lace crossbars (zero boxy slabs!)
  const lacesAndTongue = memoizeRawMesh(`hoops:shoeLaces:${key}`, () => {
    const tongue = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [0, yFloor + 0.072 * hs, 0.062 * hs],
        mid: [0, yFloor + 0.106 * hs, 0.048 * hs],
        tip: [0, yFloor + 0.138 * hs, 0.038 * hs],
        width: 0.050 * ws,
        thickness: 0.018 * hs,
        segments: 8,
        radialSegments: 10
      }),
      3
    );
    const laceBars = [0, 1, 2, 3].map((li) => {
      const lx = (0.031 - li * 0.002) * ws;
      const ly = yFloor + (0.064 + li * 0.015) * hs;
      const lz = (0.096 - li * 0.015) * hs;
      return taubinSmoothMesh(
        tubeSweepMesh(
          [
            [-lx, ly - 0.003 * hs, lz, 0.0042 * hs],
            [0, ly + 0.004 * hs, lz + 0.006 * hs, 0.0046 * hs],
            [lx, ly - 0.003 * hs, lz, 0.0042 * hs]
          ],
          10,
          true
        ),
        2
      );
    });
    return combineRaw([tongue, ...laceBars]);
  });

  // Molded TPU heel counter + lateral/medial team wing cage + smooth wraparound ankle strap
  const overlayTrim = memoizeRawMesh(`hoops:shoeTrim:${key}`, () => {
    const heelCounter = taubinSmoothMesh(
      subdivideSmoothMesh(
        loftResampledSuper(
          [
            { y: yFloor + 0.032 * hs, rx: 0.057 * ws, rz: 0.056 * hs, cz: -0.034 * hs, roundness: 0.68 },
            { y: yFloor + 0.062 * hs, rx: 0.054 * ws, rz: 0.053 * hs, cz: -0.036 * hs, roundness: 0.72 },
            { y: yFloor + 0.092 * hs, rx: 0.050 * ws, rz: 0.048 * hs, cz: -0.034 * hs, roundness: 0.78 }
          ],
          12,
          18,
          true
        ),
        1,
        0.44
      ),
      4
    );
    const sideWings = ([-1, 1] as const).map((sx) =>
      tube(
        catmullRomSpline3(
          [
            [sx * 0.054 * ws, yFloor + 0.042 * hs, 0.088 * hs],
            [sx * 0.056 * ws, yFloor + 0.066 * hs, 0.032 * hs],
            [sx * 0.051 * ws, yFloor + 0.096 * hs, -0.022 * hs]
          ],
          10
        ),
        [0.008 * hs, 0.011 * hs, 0.007 * hs],
        8
      )
    );
    const ankleStrap = taubinSmoothMesh(
      tubeSweepMesh(
        [
          [-0.049 * ws, yFloor + 0.104 * hs, 0.006 * hs, 0.0085 * hs],
          [-0.032 * ws, yFloor + 0.107 * hs, 0.044 * hs, 0.0092 * hs],
          [0, yFloor + 0.109 * hs, 0.054 * hs, 0.0095 * hs],
          [0.032 * ws, yFloor + 0.107 * hs, 0.044 * hs, 0.0092 * hs],
          [0.049 * ws, yFloor + 0.104 * hs, 0.006 * hs, 0.0085 * hs]
        ],
        10,
        true
      ),
      2
    );
    return combineRaw([heelCounter, ...sideWings, ankleStrap]);
  });

  return { upperBody, overlayTrim, midsole, outsole, lacesAndTongue };
}

/**
 * Builds a 10/10 stylized 3D streetball athlete rig (`guard` 1.92 m vs `big` 1.99 m), grounded cleanly at `y = 0`.
 * Features 20-24 station anatomical & garment lofts + `subdivideSmoothMesh`, zero joint-ball spheres, zero waist z-fighting
 * (`spine` tucked cleanly inside a thick ribbed contrast waistband with `>= 32 mm` radial clearance), wide flared shorts cuffs,
 * `sculptStylizedHeadMesh` with 4-layer eyes + catchlights + 5 diverse hairstyles, and sculpted high-top sneakers.
 */
export function buildArticulatedHoopsAthleteNode(
  id: string,
  options: HoopsAthleteRigOptions
): AuraNodeBuilder<AuraSceneNode> {
  const { kit, big = false, lookOriginal = false, position = [0, 0, 6], runtimeFactory } = options;
  const seed = athleteSeedFromId(id);
  const buildTag = big ? "big" : "guard";
  const hs = (big ? HOOPS_BIG_HEIGHT : HOOPS_GUARD_HEIGHT) / 1.748;
  const ws = (big ? 1.095 : 1.0) * hs;
  const skinHex = (kit.skin as AuraColor | undefined) ?? HOOPS_SKIN_PALETTE[seed % HOOPS_SKIN_PALETTE.length]!;
  const hairHex = HOOPS_HAIR_PALETTE[(seed >>> 1) % HOOPS_HAIR_PALETTE.length]!;
  const irisHex = HOOPS_IRIS_PALETTE[(seed >>> 2) % HOOPS_IRIS_PALETTE.length]!;
  const socksHex = kit.socks ?? "#f8fafc";
  const trimHex = kit.trim ?? "#f8fafc";
  const shoeUpperHex = kit.shoe ?? "#eef2f6";
  const hairStyle = (seed >>> 3) % 5;
  const facialStyle = (seed >>> 7) % 4;
  const wearsHeadband = ((seed >>> 5) & 1) === 0;
  const wearsShootingSleeve = ((seed >>> 6) & 1) === 0;

  const jerseyMat = material.fabric({
    name: `${id}-kit`,
    color: kit.jersey,
    roughness: 0.62,
    clearcoat: 0,
    envMapIntensity: 0.10,
    ...(lookOriginal ? {} : { sheen: 0.28, sheenColor: kit.jersey, sheenRoughness: 0.56 })
  });
  const shortsMat = material.fabric({
    name: `${id}-shorts`,
    color: kit.shorts,
    roughness: 0.64,
    clearcoat: 0,
    envMapIntensity: 0.10,
    ...(lookOriginal ? {} : { sheen: 0.24, sheenColor: kit.shorts, sheenRoughness: 0.58 })
  });
  const matteTrimMat = material.matteClay({
    name: `${id}-trim`,
    color: trimHex,
    roughness: 0.56,
    clearcoat: 0,
    envMapIntensity: 0.10
  });
  const skinMat = material.physical({
    name: `${id}-skin`,
    color: skinHex,
    roughness: 0.56,
    clearcoat: 0,
    envMapIntensity: 0.09,
    sheen: 0.10,
    sheenColor: "#f5cba7",
    sheenRoughness: 0.76
  });

  const hipsBindY = 0.96 * hs;
  const spineOffY = 0.08 * hs;
  const chestOffY = 0.16 * hs;
  const headOffY = 0.30 * hs;
  const shoulderX = 0.205 * ws;
  const shoulderOffY = 0.23 * hs;
  const upperLen = 0.255 * hs;
  const foreLen = 0.300 * hs;
  const hipX = 0.105 * ws;
  const hipOffY = -0.05 * hs;
  const thighLen = 0.43 * hs;
  const shinLen = 0.42 * hs;

  // 1. HIPS / SCULPTED BASKETBALL SHORTS PELVIS SADDLE + THICK RIBBED CONTRAST WAISTBAND + DRAWSTRING
  // Zero hip joint spheres! Wide sculpted draped pelvis saddle (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`) envelops both thigh sockets;
  // ribbed waistband sits at `rx = 0.188 * ws` with inward-rolled top lip so tucked `spine` jersey has >= 32 mm radial clearance.
  const hipsGeo = memoizeGeometry(`hoops:hips:v4:${buildTag}:${kit.shorts}:${trimHex}:${kit.jersey}`, () => {
    const pelvisShortsMesh = taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptDrapedGarmentMesh(
          [
            { y: -0.126 * hs, rx: 0.194 * ws, rz: 0.136 * ws, z: -0.006 * ws, folds: 6, foldAmp: 0.0040 * ws, superellipseN: 2.3 },
            { y: -0.094 * hs, rx: 0.196 * ws, rz: 0.139 * ws, z: -0.007 * ws, folds: 6, foldAmp: 0.0042 * ws, superellipseN: 2.25 },
            { y: -0.062 * hs, rx: 0.196 * ws, rz: 0.140 * ws, z: -0.008 * ws, folds: 6, foldAmp: 0.0038 * ws, superellipseN: 2.2 },
            { y: -0.028 * hs, rx: 0.191 * ws, rz: 0.137 * ws, z: -0.005 * ws, folds: 6, foldAmp: 0.0032 * ws, superellipseN: 2.15 },
            { y: 0.008 * hs, rx: 0.185 * ws, rz: 0.134 * ws, z: -0.002 * ws, folds: 6, foldAmp: 0.0025 * ws, superellipseN: 2.1 },
            { y: 0.036 * hs, rx: 0.180 * ws, rz: 0.131 * ws, z: 0.0, folds: 6, foldAmp: 0.0018 * ws, superellipseN: 2.05 },
            { y: 0.052 * hs, rx: 0.178 * ws, rz: 0.129 * ws, z: 0.0, folds: 6, foldAmp: 0.0012 * ws, superellipseN: 2.05 }
          ],
          { ringPoints: 22, capEnds: true, smoothPasses: 4 }
        ),
        1,
        0.46
      ),
      3
    );
    // Thick elastic ribbed contrast waistband (`y = +0.048..+0.106 * hs`) with inward-rolled top lip closing to `rx = 0.140 * ws`
    const waistbandRibbed = taubinSmoothMesh(
      subdivideSmoothMesh(
        loftResampledSuper(
          [
            { y: 0.046 * hs, rx: 0.179 * ws, rz: 0.130 * ws, roundness: 0.72 },
            { y: 0.056 * hs, rx: 0.189 * ws, rz: 0.140 * ws, roundness: 0.72 },
            { y: 0.074 * hs, rx: 0.187 * ws, rz: 0.138 * ws, roundness: 0.72 },
            { y: 0.092 * hs, rx: 0.189 * ws, rz: 0.140 * ws, roundness: 0.72 },
            { y: 0.106 * hs, rx: 0.178 * ws, rz: 0.129 * ws, roundness: 0.74 },
            { y: 0.098 * hs, rx: 0.138 * ws, rz: 0.092 * ws, roundness: 0.76 }
          ],
          20,
          20,
          true
        ),
        1,
        0.38
      ),
      3
    );
    // Contoured hip side-panel stripes stopping cleanly below the waistband (`y <= +0.042 * hs`)
    const hipSideTrim = combineRaw(
      ([-1, 1] as const).map((sx) =>
        tube(
          catmullRomSpline3(
            [
              [sx * 0.197 * ws, -0.112 * hs, 0],
              [sx * 0.199 * ws, -0.055 * hs, 0],
              [sx * 0.187 * ws, 0.038 * hs, 0]
            ],
            10
          ),
          0.011 * ws,
          7
        )
      )
    );
    // Hanging front basketball drawstring cords + team-accent aglet tips
    const drawstringCords = combineRaw(
      ([-1, 1] as const).map((sx) =>
        tube(
          catmullRomSpline3(
            [
              [sx * 0.015 * ws, 0.080 * hs, 0.141 * ws],
              [sx * 0.024 * ws, 0.044 * hs, 0.146 * ws],
              [sx * 0.020 * ws, 0.008 * hs, 0.143 * ws]
            ],
            8
          ),
          0.0045 * ws,
          6
        )
      )
    );
    const drawstringAglets = combineRaw(
      ([-1, 1] as const).map((sx) =>
        place(icosphereSmoothMesh(0.0055 * ws, 1, 0, sx > 0 ? 5 : 7), [sx * 0.020 * ws, 0.002 * hs, 0.143 * ws], [0, 0, 0], [0.9, 1.45, 0.9])
      )
    );
    const waistbandAccentStripe = loftResampledSuper(
      [
        { y: 0.070 * hs, rx: 0.190 * ws, rz: 0.141 * ws, roundness: 0.72 },
        { y: 0.082 * hs, rx: 0.190 * ws, rz: 0.141 * ws, roundness: 0.72 }
      ],
      6,
      20,
      false
    );

    const merged = bakeMeshCavityAO(
      combineRaw([
        paintMeshColors(pelvisShortsMesh, kit.shorts),
        paintMeshColors(combineRaw([waistbandRibbed, hipSideTrim, drawstringCords]), trimHex),
        paintMeshColors(combineRaw([waistbandAccentStripe, drawstringAglets]), kit.jersey)
      ]),
      0.24
    );
    return mergeRawMeshes([merged]);
  });
  const hipsMeshNode = geometry.custom(hipsGeo, {
    name: `${id}-hips-mesh`,
    material: material.fabric({ color: "#fffef9", roughness: 0.64, clearcoat: 0, envMapIntensity: 0.10, ...(lookOriginal ? {} : { sheen: 0.22, sheenRoughness: 0.58 }) }),
    castShadow: true,
    receiveShadow: true
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;

  // 2. SPINE TUCKED MID-WAIST JERSEY (`spine` pivots at `hips y = +0.08 * hs` right inside the contrast waistband!)
  // Because `rx = 0.144..0.156 * ws` and `rz = 0.096..0.106 * ws` inside the `0.189 x 0.140 * ws` waistband,
  // there is >= 32 mm radial clearance across crouch, twist, sprint, and dunk arch — zero sawtooth z-fighting!
  const spineGeo = memoizeGeometry(`hoops:spine:v5:${buildTag}`, () => {
    const spineLoft = taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptDrapedGarmentMesh(
          [
            { y: -0.032 * hs, rx: 0.144 * ws, rz: 0.096 * ws, z: 0.002 * ws, folds: 5, foldAmp: 0.0022 * ws, superellipseN: 2.1 },
            { y: -0.006 * hs, rx: 0.147 * ws, rz: 0.099 * ws, z: 0.003 * ws, folds: 5, foldAmp: 0.0028 * ws, superellipseN: 2.1 },
            { y: 0.025 * hs, rx: 0.151 * ws, rz: 0.102 * ws, z: 0.004 * ws, folds: 5, foldAmp: 0.0032 * ws, superellipseN: 2.12 },
            { y: 0.062 * hs, rx: 0.156 * ws, rz: 0.106 * ws, z: 0.005 * ws, folds: 5, foldAmp: 0.0030 * ws, superellipseN: 2.15 },
            { y: 0.102 * hs, rx: 0.157 * ws, rz: 0.107 * ws, z: 0.005 * ws, folds: 5, foldAmp: 0.0024 * ws, superellipseN: 2.16 },
            { y: 0.138 * hs, rx: 0.148 * ws, rz: 0.100 * ws, z: 0.005 * ws, folds: 5, foldAmp: 0.0016 * ws, superellipseN: 2.12 },
            { y: 0.172 * hs, rx: 0.136 * ws, rz: 0.092 * ws, z: 0.004 * ws, folds: 5, foldAmp: 0.0010 * ws, superellipseN: 2.1 }
          ],
          { ringPoints: 22, capEnds: true, smoothPasses: 4 }
        ),
        1,
        0.46
      ),
      3
    );
    return mergeRawMeshes([bakeMeshCavityAO(spineLoft, 0.24)]);
  });
  const spineMeshNode = geometry.custom(spineGeo, {
    name: `${id}-spine-mesh`,
    material: jerseyMat,
    castShadow: true,
    receiveShadow: true
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;

  // 3. CHEST SCULPTED V-TAPER SLEEVELESS BASKETBALL TANK (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`) + CONTOURED V-NECK / ARMHOLES / NUMBERS + TRAPS
  const chestTankMesh = bakeMeshCavityAO(
    taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptDrapedGarmentMesh(
          [
            // Seamless one-piece tank: the hem continues 75 mm down over the tucked `spine` loft (which narrows inside it),
            // so there is no bulging ring crease at the chest/spine pivot in any twist or lean.
            { y: -0.078 * hs, rx: 0.160 * ws, rz: 0.109 * ws, z: 0.005 * ws, folds: 5, foldAmp: 0.0020 * ws, superellipseN: 2.12 },
            { y: -0.054 * hs, rx: 0.161 * ws, rz: 0.110 * ws, z: 0.005 * ws, folds: 5, foldAmp: 0.0022 * ws, superellipseN: 2.13 },
            { y: -0.030 * hs, rx: 0.163 * ws, rz: 0.111 * ws, z: 0.005 * ws, folds: 5, foldAmp: 0.0024 * ws, superellipseN: 2.15 },
            { y: 0.008 * hs, rx: 0.168 * ws, rz: 0.115 * ws, z: 0.006 * ws, folds: 5, foldAmp: 0.0028 * ws, superellipseN: 2.2 },
            { y: 0.052 * hs, rx: 0.178 * ws, rz: 0.122 * ws, z: 0.008 * ws, folds: 4, foldAmp: 0.0026 * ws, superellipseN: 2.28 },
            { y: 0.098 * hs, rx: 0.190 * ws, rz: 0.129 * ws, z: 0.009 * ws, folds: 4, foldAmp: 0.0022 * ws, superellipseN: 2.34 },
            { y: 0.148 * hs, rx: 0.200 * ws, rz: 0.134 * ws, z: 0.010 * ws, folds: 4, foldAmp: 0.0018 * ws, superellipseN: 2.38 },
            { y: 0.186 * hs, rx: 0.194 * ws, rz: 0.128 * ws, z: 0.008 * ws, folds: 4, foldAmp: 0.0014 * ws, superellipseN: 2.32 },
            { y: 0.222 * hs, rx: 0.184 * ws, rz: 0.118 * ws, z: 0.005 * ws, folds: 4, foldAmp: 0.0010 * ws, superellipseN: 2.24 },
            { y: 0.258 * hs, rx: 0.162 * ws, rz: 0.104 * ws, z: 0.003 * ws, superellipseN: 2.16 },
            { y: 0.284 * hs, rx: 0.138 * ws, rz: 0.088 * ws, z: 0.002 * ws, superellipseN: 2.08 }
          ],
          { ringPoints: 22, capEnds: true, smoothPasses: 4 }
        ),
        1,
        0.46
      ),
      4
    ),
    0.24
  );

  // Contoured 3D V-neck rib-knit collar ring dipping cleanly in front (`+Z`) and rising at nape (`-Z`)
  const vNeckPts: V3[] = [];
  const neckSegs = 24;
  for (let i = 0; i <= neckSegs; i++) {
    const a = (i / neckSegs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const vDip = sa > 0 ? Math.pow(sa, 1.65) * 0.048 * hs : -sa * 0.008 * hs;
    const zPush = sa > 0 ? Math.pow(sa, 1.4) * 0.022 * ws : 0;
    vNeckPts.push([ca * 0.086 * ws, 0.278 * hs - vDip, sa * 0.080 * ws + 0.005 * ws + zPush]);
  }
  // Contoured armhole rib-knit piping rings & V-taper side stripes (+5.5 mm proud of tank hull)
  const armholeTrim = ([-1, 1] as const).map((sx) => {
    const pts: V3[] = [];
    for (let i = 0; i <= 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const dy = Math.sin(a) * 0.072 * hs;
      const dz = Math.cos(a) * 0.068 * ws;
      const xContour = sx * (0.188 - Math.max(0, Math.sin(a)) * 0.026) * ws;
      pts.push([xContour, 0.208 * hs + dy, dz + 0.004 * ws]);
    }
    return tube(pts, 0.0105 * hs, 7, false);
  });
  const chestSideTrim = ([-1, 1] as const).map((sx) =>
    tube(
      catmullRomSpline3(
        [
          [sx * 0.174 * ws, 0.014 * hs, 0.006 * ws],
          [sx * 0.189 * ws, 0.078 * hs, 0.008 * ws],
          [sx * 0.202 * ws, 0.138 * hs, 0.008 * ws]
        ],
        10
      ),
      0.010 * ws,
      7
    )
  );
  // Arched front court wordmark stripe + proud 7-segment tackle-twill numbers front & back
  const chestWordmarkArc = tube(
    catmullRomSpline3(
      [
        [-0.108 * ws, 0.168 * hs, 0.126 * ws],
        [-0.054 * ws, 0.180 * hs, 0.143 * ws],
        [0, 0.184 * hs, 0.148 * ws],
        [0.054 * ws, 0.180 * hs, 0.143 * ws],
        [0.108 * ws, 0.168 * hs, 0.126 * ws]
      ],
      14
    ),
    0.012 * hs,
    7
  );
  const chestTrimMesh = bakeMeshCavityAO(
    combineRaw([
      tube(vNeckPts, 0.0115 * hs, 8, false),
      ...armholeTrim,
      ...chestSideTrim,
      chestWordmarkArc,
      buildJerseyNumberMesh(seed, ws, hs, 0.098 * hs, 0.136 * ws, true),
      buildJerseyNumberMesh(seed, ws, hs * 1.06, 0.126 * hs, -0.124 * ws, false)
    ]),
    0.24
  );

  // 18-station sculpted trapezius + clavicle shelf rising out of V-neck collar into neck
  const chestTrapsSkinMesh = bakeMeshCavityAO(
    taubinSmoothMesh(
      subdivideSmoothMesh(
        loftResampledSuper(
          [
            { y: 0.246 * hs, rx: 0.128 * ws, rz: 0.080 * ws, cz: 0.003 * ws, roundness: 0.72 },
            { y: 0.278 * hs, rx: 0.098 * ws, rz: 0.074 * ws, cz: 0.004 * ws, roundness: 0.76 },
            { y: 0.308 * hs, rx: 0.062 * ws, rz: 0.064 * ws, cz: 0.004 * ws, roundness: 0.82 }
          ],
          18,
          18,
          true
        ),
        1,
        0.48
      ),
      4
    ),
    0.24
  );
  const chestMeshNode = multiNode(
    `${id}-chest-mesh`,
    [
      { mesh: chestTankMesh, material: jerseyMat },
      { mesh: chestTrimMesh, material: matteTrimMat },
      { mesh: chestTrapsSkinMesh, material: skinMat }
    ],
    { castShadow: true, receiveShadow: true }
  );

  // 4. EXPRESSIVE PORCELAIN-SMOOTH SDF HEAD (`sculptOrganicSdfMesh` + `analyticNormals: true` — ZERO post-`taubinSmoothMesh`!) + 4-LAYER EYES + 5 HAIRSTYLES
  const headGeo = memoizeGeometry(
    `hoops:head:v5:${hs.toFixed(3)}:${skinHex}:${hairHex}:${irisHex}:${hairStyle}:${facialStyle}:${wearsHeadband ? kit.jersey : "none"}`,
    () => {
      const faceShapeIdx = seed % 3;
      const headSkinMesh = memoizeRawMesh(`hoops:headSdf:${buildTag}:${faceShapeIdx}`, () =>
        sculptOrganicSdfMesh({
          boundsMin: [-0.125 * hs, -0.048 * hs, -0.132 * hs],
          boundsMax: [0.125 * hs, 0.250 * hs, 0.138 * hs],
          resolution: [24, 28, 26],
          taubinIterations: 7,
          projectToIso: 0.94,
          evaluate: (x, y, z) => {
            const p: V3 = [x, y, z];
            const jawWidth = (0.068 + faceShapeIdx * 0.0025) * hs;
            const cranium = sdfEllipsoid(p, [0, 0.146 * hs, -0.004 * hs], [0.088 * hs, 0.094 * hs, 0.098 * hs]);
            const jaw = sdfEllipsoid(p, [0, 0.094 * hs, 0.020 * hs], [jawWidth, 0.060 * hs, 0.072 * hs]);
            const chin = sdfEllipsoid(p, [0, 0.064 * hs, 0.060 * hs], [0.033 * hs, 0.023 * hs, 0.032 * hs]);
            const cheekL = sdfEllipsoid(p, [-0.054 * hs, 0.118 * hs, 0.048 * hs], [0.034 * hs, 0.030 * hs, 0.036 * hs]);
            const cheekR = sdfEllipsoid(p, [0.054 * hs, 0.118 * hs, 0.048 * hs], [0.034 * hs, 0.030 * hs, 0.036 * hs]);
            const brow = sdfCapsule(p, [-0.044 * hs, 0.152 * hs, 0.078 * hs], [0.044 * hs, 0.152 * hs, 0.078 * hs], 0.013 * hs);
            const socketL = sdfEllipsoid(p, [-0.032 * hs, 0.136 * hs, 0.092 * hs], [0.020 * hs, 0.014 * hs, 0.015 * hs]);
            const socketR = sdfEllipsoid(p, [0.032 * hs, 0.136 * hs, 0.092 * hs], [0.020 * hs, 0.014 * hs, 0.015 * hs]);
            const noseBridge = sdfCapsule(p, [0, 0.142 * hs, 0.082 * hs], [0, 0.114 * hs, 0.104 * hs], 0.0115 * hs);
            const noseTip = sdfEllipsoid(p, [0, 0.112 * hs, 0.106 * hs], [0.014 * hs, 0.012 * hs, 0.015 * hs]);
            const lips = sdfCapsule(p, [-0.015 * hs, 0.088 * hs, 0.086 * hs], [0.015 * hs, 0.088 * hs, 0.086 * hs], 0.0085 * hs);
            const earL = sdfEllipsoid(p, [-0.089 * hs, 0.124 * hs, -0.004 * hs], [0.014 * hs, 0.025 * hs, 0.018 * hs]);
            const earR = sdfEllipsoid(p, [0.089 * hs, 0.124 * hs, -0.004 * hs], [0.014 * hs, 0.025 * hs, 0.018 * hs]);
            const neck = sdfTaperedCapsule(
              p,
              [0, -0.030 * hs, -0.002 * hs],
              [0, 0.088 * hs, 0.004 * hs],
              0.055 * ws,
              0.050 * ws
            );
            let d = sdfSmoothUnion(cranium, jaw, 0.032 * hs);
            d = sdfSmoothUnion(d, chin, 0.022 * hs);
            d = sdfSmoothUnion(d, cheekL, 0.024 * hs);
            d = sdfSmoothUnion(d, cheekR, 0.024 * hs);
            d = sdfSmoothUnion(d, brow, 0.016 * hs);
            d = sdfSmoothSubtract(d, socketL, 0.012 * hs);
            d = sdfSmoothSubtract(d, socketR, 0.012 * hs);
            d = sdfSmoothUnion(d, noseBridge, 0.013 * hs);
            d = sdfSmoothUnion(d, noseTip, 0.012 * hs);
            d = sdfSmoothUnion(d, lips, 0.010 * hs);
            d = sdfSmoothUnion(d, earL, 0.012 * hs);
            d = sdfSmoothUnion(d, earR, 0.012 * hs);
            d = sdfSmoothUnion(d, neck, 0.028 * hs);
            return d;
          }
        })
      );

      // 4-layer smooth icosphere eyes (`noiseAmp = 0` -> `analyticNormals: true`!): sclera -> iris -> pupil -> catchlight
      const scleraMesh = combineRaw(
        ([-1, 1] as const).map((sx) =>
          place(
            icosphereSmoothMesh(0.0145 * hs, 2, 0, 2),
            [sx * 0.032 * hs, 0.136 * hs, 0.088 * hs],
            [0, sx * 0.16, 0],
            [1.18, 0.82, 0.52]
          )
        )
      );
      const irisMesh = combineRaw(
        ([-1, 1] as const).map((sx) =>
          place(
            icosphereSmoothMesh(0.0092 * hs, 2, 0, 3),
            [sx * 0.0315 * hs, 0.136 * hs, 0.0945 * hs],
            [0, sx * 0.14, 0],
            [0.95, 0.95, 0.38]
          )
        )
      );
      const pupilMesh = combineRaw(
        ([-1, 1] as const).map((sx) =>
          place(
            icosphereSmoothMesh(0.0052 * hs, 1, 0, 5),
            [sx * 0.0312 * hs, 0.136 * hs, 0.0975 * hs],
            [0, sx * 0.14, 0],
            [0.92, 0.92, 0.35]
          )
        )
      );
      const catchlightMesh = combineRaw(
        ([-1, 1] as const).map((sx) =>
          place(
            icosphereSmoothMesh(0.0024 * hs, 1, 0, 7),
            [(sx * 0.0312 + 0.0026) * hs, 0.1385 * hs, 0.0992 * hs]
          )
        )
      );

      // Expressive sculpted brows (`sculptCurvedHairLockMesh`) + smooth curved lip bow + smooth facial hair variants (zero boxy primitives!)
      const browsMesh = combineRaw(
        ([-1, 1] as const).map((sx) =>
          taubinSmoothMesh(
            sculptCurvedHairLockMesh({
              root: [sx * 0.015 * hs, 0.151 * hs, 0.095 * hs],
              mid: [sx * 0.033 * hs, 0.157 * hs, 0.093 * hs],
              tip: [sx * 0.049 * hs, 0.150 * hs, 0.082 * hs],
              width: 0.009 * hs,
              thickness: 0.006 * hs,
              segments: 7,
              radialSegments: 8
            }),
            2
          )
        )
      );
      const lipsMesh = taubinSmoothMesh(
        tubeSweepMesh(
          [
            [-0.015 * hs, 0.088 * hs, 0.091 * hs, 0.0038 * hs],
            [0, 0.089 * hs, 0.096 * hs, 0.0046 * hs],
            [0.015 * hs, 0.088 * hs, 0.091 * hs, 0.0038 * hs]
          ],
          8,
          true
        ),
        2
      );

      const facialHairParts: RawMesh[] = [];
      if (facialStyle === 1) {
        // Smooth sculpted chin goatee + mustache
        facialHairParts.push(
          taubinSmoothMesh(
            sculptCurvedHairLockMesh({
              root: [-0.016 * hs, 0.068 * hs, 0.080 * hs],
              mid: [0, 0.058 * hs, 0.086 * hs],
              tip: [0.016 * hs, 0.068 * hs, 0.080 * hs],
              width: 0.022 * hs,
              thickness: 0.014 * hs,
              segments: 7,
              radialSegments: 8
            }),
            2
          ),
          tube(
            catmullRomSpline3([[-0.020 * hs, 0.098 * hs, 0.091 * hs], [0, 0.102 * hs, 0.096 * hs], [0.020 * hs, 0.098 * hs, 0.091 * hs]], 8),
            0.0038 * hs,
            8
          )
        );
      } else if (facialStyle === 2) {
        // Full streetball jaw beard
        facialHairParts.push(
          taubinSmoothMesh(
            tube(
              catmullRomSpline3(
                [
                  [-0.072 * hs, 0.112 * hs, 0.022 * hs],
                  [-0.056 * hs, 0.072 * hs, 0.064 * hs],
                  [0, 0.056 * hs, 0.084 * hs],
                  [0.056 * hs, 0.072 * hs, 0.064 * hs],
                  [0.072 * hs, 0.112 * hs, 0.022 * hs]
                ],
                14
              ),
              [0.008 * hs, 0.013 * hs, 0.016 * hs, 0.013 * hs, 0.008 * hs],
              9
            ),
            2
          )
        );
      } else if (facialStyle === 3) {
        // Sleek mustache + smooth teardrop soul patch
        facialHairParts.push(
          tube(
            catmullRomSpline3([[-0.021 * hs, 0.098 * hs, 0.091 * hs], [0, 0.102 * hs, 0.096 * hs], [0.021 * hs, 0.098 * hs, 0.091 * hs]], 8),
            0.0038 * hs,
            8
          ),
          place(icosphereSmoothMesh(0.0056 * hs, 1, 0, 9), [0, 0.075 * hs, 0.089 * hs], [0, 0, 0], [0.85, 1.15, 0.65])
        );
      }

      const headHairMesh = buildHoopsHairMesh(hairStyle, hs, seed);
      const skinBaked = bakeMeshCavityAO(paintMeshColors(headSkinMesh, skinHex), 0.20);
      const detailParts: RawMesh[] = [
        paintMeshColors(lipsMesh, "#522e1b"),
        paintMeshColors(combineRaw([headHairMesh, browsMesh, ...facialHairParts]), hairHex),
        paintMeshColors(scleraMesh, "#f8fafc"),
        paintMeshColors(irisMesh, irisHex),
        paintMeshColors(pupilMesh, "#111827")
      ];
      if (wearsHeadband) {
        const headbandMesh = taubinSmoothMesh(
          subdivideSmoothMesh(
            loftResampledSuper(
              [
                { y: 0.156 * hs, rx: 0.093 * hs, rz: 0.105 * hs, cz: 0.005 * hs, roundness: 0.78 },
                { y: 0.168 * hs, rx: 0.095 * hs, rz: 0.107 * hs, cz: 0.005 * hs, roundness: 0.78 },
                { y: 0.180 * hs, rx: 0.093 * hs, rz: 0.105 * hs, cz: 0.005 * hs, roundness: 0.78 }
              ],
              10,
              22,
              true
            ),
            1,
            0.38
          ),
          4
        );
        const headbandBadge = taubinSmoothMesh(
          tubeSweepMesh(
            [
              [-0.012 * hs, 0.168 * hs, 0.109 * hs, 0.0055 * hs],
              [0, 0.168 * hs, 0.111 * hs, 0.0062 * hs],
              [0.012 * hs, 0.168 * hs, 0.109 * hs, 0.0055 * hs]
            ],
            8,
            true
          ),
          2
        );
        detailParts.push(paintMeshColors(headbandMesh, kit.jersey));
        detailParts.push(paintMeshColors(headbandBadge, trimHex));
      }
      const bakedDetails = bakeMeshCavityAO(combineRaw(detailParts), 0.24);
      return mergeRawMeshes([skinBaked, bakedDetails, paintMeshColors(catchlightMesh, "#ffffff")]);
    }
  );
  const headMeshNode = geometry.custom(headGeo, {
    name: `${id}-head-mesh`,
    material: material.matteClay({ color: "#fffdf8", roughness: 0.58, clearcoat: 0, envMapIntensity: 0.09 }),
    castShadow: false,
    receiveShadow: true
  }) as unknown as AuraNodeBuilder<AuraSceneNode>;

  // 5. MUSCULAR ARMS (20-station `sculptAnatomicalLimbMesh` + `subdivideSmoothMesh` + `taubinSmoothMesh` — ZERO sphere shoulder balls!)
  const buildUpperArmNode = (side: "l" | "r", sleeved: boolean): AuraNodeBuilder<AuraSceneNode> => {
    const sgn = side === "l" ? 1 : -1;
    if (!sleeved) {
      const bareSpec = memoizeGeometry(`hoops:upperArm:v4:${buildTag}:${side}`, () => {
        const stations = resampleAnatomicalStations(
          [
            { pos: [-sgn * 0.012 * ws, 0.018 * hs, 0], rx: 0.048 * ws, rz: 0.050 * ws, zOffset: 0 },
            { pos: [sgn * 0.002 * ws, -0.036 * hs, 0.002 * hs], rx: 0.056 * ws, rz: 0.059 * ws, zOffset: 0.002 * hs },
            { pos: [0, -0.098 * hs, 0.002 * hs], rx: 0.052 * ws, rz: 0.056 * ws, zOffset: 0.003 * hs },
            { pos: [-sgn * 0.003 * ws, -0.156 * hs, 0.004 * hs], rx: 0.055 * ws, rz: 0.060 * ws, zOffset: 0.005 * hs },
            { pos: [0, -upperLen, 0], rx: 0.043 * ws, rz: 0.046 * ws, zOffset: 0 }
          ],
          20
        );
        const limb = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(stations, { ringPoints: 18, capEnds: true, muscleBiasZ: 0.004 * hs, peakT: 0.56 }),
            1,
            0.42
          ),
          4
        );
        return mergeRawMeshes([bakeMeshCavityAO(limb, 0.24)]);
      });
      return geometry.custom(bareSpec, {
        name: `${id}-upper-arm-${side}-mesh`,
        material: skinMat,
        castShadow: false,
        receiveShadow: true
      }) as unknown as AuraNodeBuilder<AuraSceneNode>;
    }
    const sleevedSpec = memoizeGeometry(
      `hoops:upperArmSleeve:v4:${buildTag}:${side}:${skinHex}:${kit.shorts}:${trimHex}`,
      () => {
        const deltoidStations = resampleAnatomicalStations(
          [
            { pos: [-sgn * 0.012 * ws, 0.018 * hs, 0], rx: 0.048 * ws, rz: 0.050 * ws },
            { pos: [sgn * 0.002 * ws, -0.036 * hs, 0.002 * hs], rx: 0.056 * ws, rz: 0.059 * ws },
            { pos: [0, -upperLen * 0.41, 0.002 * hs], rx: 0.050 * ws, rz: 0.053 * ws }
          ],
          18
        );
        const deltoidSkin = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(deltoidStations, { ringPoints: 18, capEnds: true }),
            1,
            0.42
          ),
          4
        );
        // Compression shooting sleeve steps +4 mm proud outside the bare deltoid insertion (`zero` coplanar overlap)
        const sleeveStations = resampleAnatomicalStations(
          [
            { pos: [0, -upperLen * 0.37, 0.002 * hs], rx: 0.056 * ws, rz: 0.060 * ws },
            { pos: [-sgn * 0.003 * ws, -upperLen * 0.64, 0.004 * hs], rx: 0.057 * ws, rz: 0.062 * ws },
            { pos: [0, -upperLen, 0], rx: 0.046 * ws, rz: 0.049 * ws }
          ],
          18
        );
        const sleeveUpper = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(sleeveStations, { ringPoints: 18, capEnds: true }),
            1,
            0.42
          ),
          4
        );
        const sleeveTopWelt = loftResampledSuper(
          [
            { y: -upperLen * 0.40, rx: 0.058 * ws, rz: 0.062 * ws, cz: 0.002 * hs, roundness: 0.76 },
            { y: -upperLen * 0.36, rx: 0.058 * ws, rz: 0.062 * ws, cz: 0.002 * hs, roundness: 0.76 }
          ],
          6,
          18,
          true
        );
        return mergeRawMeshes([
          bakeMeshCavityAO(
            combineRaw([
              paintMeshColors(deltoidSkin, skinHex),
              paintMeshColors(sleeveUpper, kit.shorts),
              paintMeshColors(sleeveTopWelt, trimHex)
            ]),
            0.24
          )
        ]);
      }
    );
    return geometry.custom(sleevedSpec, {
      name: `${id}-upper-arm-${side}-mesh`,
      material: material.physical({ color: "#fdfaf6", roughness: 0.58, clearcoat: 0, envMapIntensity: 0.10 }),
      castShadow: false,
      receiveShadow: true
    }) as unknown as AuraNodeBuilder<AuraSceneNode>;
  };

  const buildForearmAndHandNode = (side: "l" | "r", sleeved: boolean): AuraNodeBuilder<AuraSceneNode> => {
    const sgn = side === "l" ? 1 : -1;
    const wristY = -foreLen + 0.068 * hs;
    const palmY = -foreLen;
    const foreSpec = memoizeGeometry(
      `hoops:forearm:v5:${buildTag}:${side}:${sleeved ? kit.shorts : "bare"}:${skinHex}:${kit.jersey}:${trimHex}`,
      () => {
        const foreRadiusScale = sleeved ? 1.04 : 1.0;
        const forearmStations = resampleAnatomicalStations(
          [
            { pos: [0, 0.014 * hs, 0], rx: 0.044 * ws * foreRadiusScale, rz: 0.047 * ws * foreRadiusScale, zOffset: 0 },
            { pos: [0, -foreLen * 0.26, 0.003 * hs], rx: 0.048 * ws * foreRadiusScale, rz: 0.052 * ws * foreRadiusScale, zOffset: 0.003 * hs },
            { pos: [0, -foreLen * 0.55, 0.007 * hs], rx: 0.040 * ws * foreRadiusScale, rz: 0.043 * ws * foreRadiusScale, zOffset: 0.003 * hs },
            { pos: [0, wristY, 0.012 * hs], rx: 0.032 * ws, rz: 0.035 * ws, zOffset: 0.002 * hs }
          ],
          20
        );
        const forearmShaft = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(forearmStations, { ringPoints: 20, capEnds: true, muscleBiasZ: 0.003 * hs, peakT: 0.28 }),
            1,
            0.42
          ),
          4
        );
        // Porcelain-smooth unified SDF basketball hand (`sculptOrganicSdfMesh` + `analyticNormals: true` — ZERO post-`taubinSmoothMesh`!)
        const handSkin = memoizeRawMesh(`hoops:handSdf:${buildTag}:${side}`, () =>
          sculptOrganicSdfMesh({
            boundsMin: [-0.072 * ws, palmY - 0.088 * hs, -0.020 * hs],
            boundsMax: [0.072 * ws, wristY + 0.022 * hs, 0.072 * hs],
            resolution: [20, 22, 18],
            taubinIterations: 7,
            projectToIso: 0.94,
            evaluate: (x, y, z) => {
              const p: V3 = [x, y, z];
              const wristDome = sdfEllipsoid(p, [0, wristY + 0.004 * hs, 0.013 * hs], [0.031 * ws, 0.018 * hs, 0.026 * ws]);
              const palm = sdfEllipsoid(p, [0, palmY + 0.008 * hs, 0.019 * hs], [0.038 * ws, 0.034 * hs, 0.018 * ws]);
              let d = sdfSmoothUnion(wristDome, palm, 0.014 * hs);
              const fingerXs = [-0.026, -0.0088, 0.0088, 0.026] as const;
              const fingerLens = [0.88, 1.0, 0.96, 0.82] as const;
              for (let fi = 0; fi < 4; fi++) {
                const fx = fingerXs[fi]! * ws;
                const fl = fingerLens[fi]!;
                const fProx = sdfTaperedCapsule(
                  p,
                  [fx, palmY - 0.004 * hs, 0.021 * hs],
                  [fx * 1.12, palmY - 0.036 * fl * hs, 0.033 * hs],
                  0.0084 * ws,
                  0.0074 * ws
                );
                const fDist = sdfTaperedCapsule(
                  p,
                  [fx * 1.12, palmY - 0.036 * fl * hs, 0.033 * hs],
                  [fx * 1.16, palmY - 0.064 * fl * hs, 0.046 * hs],
                  0.0074 * ws,
                  0.0062 * ws
                );
                d = sdfSmoothUnion(d, sdfSmoothUnion(fProx, fDist, 0.005 * hs), 0.009 * hs);
              }
              const thumbProx = sdfTaperedCapsule(
                p,
                [-sgn * 0.026 * ws, wristY - 0.015 * hs, 0.021 * hs],
                [-sgn * 0.046 * ws, palmY - 0.004 * hs, 0.037 * hs],
                0.0096 * ws,
                0.0082 * ws
              );
              const thumbDist = sdfTaperedCapsule(
                p,
                [-sgn * 0.046 * ws, palmY - 0.004 * hs, 0.037 * hs],
                [-sgn * 0.054 * ws, palmY - 0.025 * hs, 0.048 * hs],
                0.0082 * ws,
                0.0068 * ws
              );
              d = sdfSmoothUnion(d, sdfSmoothUnion(thumbProx, thumbDist, 0.005 * hs), 0.010 * hs);
              return d;
            }
          })
        );
        // Ribbed terrycloth wristband (+5 mm proud around wrist)
        const wristband = subdivideSmoothMesh(
          loftResampledSuper(
            [
              { y: wristY - 0.004 * hs, rx: 0.038 * ws, rz: 0.041 * ws, cz: 0.011 * hs, roundness: 0.78 },
              { y: wristY + 0.018 * hs, rx: 0.041 * ws, rz: 0.044 * ws, cz: 0.010 * hs, roundness: 0.78 },
              { y: wristY + 0.038 * hs, rx: 0.039 * ws, rz: 0.042 * ws, cz: 0.009 * hs, roundness: 0.78 }
            ],
            10,
            18,
            true
          ),
          1,
          0.38
        );
        const wristbandStripe = loftResampledSuper(
          [
            { y: wristY + 0.013 * hs, rx: 0.0425 * ws, rz: 0.0455 * ws, cz: 0.010 * hs, roundness: 0.78 },
            { y: wristY + 0.022 * hs, rx: 0.0425 * ws, rz: 0.0455 * ws, cz: 0.010 * hs, roundness: 0.78 }
          ],
          5,
          18,
          false
        );
        const handBaked = bakeMeshCavityAO(paintMeshColors(handSkin, skinHex), 0.20);
        const shaftAndBandParts = sleeved
          ? [
              paintMeshColors(forearmShaft, kit.shorts),
              paintMeshColors(wristband, kit.jersey),
              paintMeshColors(wristbandStripe, trimHex)
            ]
          : [
              paintMeshColors(forearmShaft, skinHex),
              paintMeshColors(wristband, kit.jersey),
              paintMeshColors(wristbandStripe, trimHex)
            ];
        return mergeRawMeshes([bakeMeshCavityAO(combineRaw(shaftAndBandParts), 0.24), handBaked]);
      }
    );
    return geometry.custom(foreSpec, {
      name: `${id}-forearm-${side}-mesh`,
      material: material.fabric({ color: side === "l" ? "#fafcff" : "#ffffff", roughness: 0.58, clearcoat: 0, envMapIntensity: 0.09 }),
      castShadow: false,
      receiveShadow: true
    }) as unknown as AuraNodeBuilder<AuraSceneNode>;
  };

  // 6. WIDE FLARED BASKETBALL SHORTS CUFFS (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`) + 20-STATION MUSCULAR QUADS/CALVES + HIGH-TOP SNEAKERS
  const buildThighNode = (side: "l" | "r"): AuraNodeBuilder<AuraSceneNode> => {
    const sgn = side === "l" ? 1 : -1;
    // Draped flared basketball shorts leg with soft cloth folds & inward hollow cuff return lip (`rx = 0.118 -> 0.078 * ws`)
    const shortsLegMesh = bakeMeshCavityAO(
      taubinSmoothMesh(
        subdivideSmoothMesh(
          sculptDrapedGarmentMesh(
            [
              { y: 0.036 * hs, rx: 0.090 * ws, rz: 0.096 * ws, folds: 6, foldAmp: 0.0022 * ws, superellipseN: 2.08 },
              { y: -thighLen * 0.12, rx: 0.096 * ws, rz: 0.102 * ws, folds: 6, foldAmp: 0.0032 * ws, superellipseN: 2.12 },
              { y: -thighLen * 0.28, rx: 0.104 * ws, rz: 0.110 * ws, folds: 6, foldAmp: 0.0040 * ws, superellipseN: 2.16 },
              { y: -thighLen * 0.46, rx: 0.112 * ws, rz: 0.118 * ws, folds: 6, foldAmp: 0.0046 * ws, superellipseN: 2.2 },
              { y: -thighLen * 0.62, rx: 0.118 * ws, rz: 0.124 * ws, folds: 6, foldAmp: 0.0048 * ws, superellipseN: 2.22 },
              { y: -thighLen * 0.55, rx: 0.078 * ws, rz: 0.082 * ws, folds: 6, foldAmp: 0.0020 * ws, superellipseN: 2.08 }
            ],
            { ringPoints: 22, capEnds: true, smoothPasses: 3 }
          ),
          1,
          0.40
        ),
        3
      ),
      0.24
    );
    // Contoured flared shorts side stripe + bottom cuff rib-knit band (+5 mm proud of flared shorts hull)
    const shortsSideAndCuffTrim = bakeMeshCavityAO(
      combineRaw([
        tube(
          catmullRomSpline3(
            [
              [sgn * 0.095 * ws, 0.018 * hs, 0],
              [sgn * 0.108 * ws, -thighLen * 0.28, 0],
              [sgn * 0.120 * ws, -thighLen * 0.58, 0]
            ],
            12
          ),
          0.0095 * ws,
          7
        ),
        loftResampledSuper(
          [
            { y: -thighLen * 0.615, rx: 0.122 * ws, rz: 0.128 * ws, roundness: 0.64 },
            { y: -thighLen * 0.555, rx: 0.119 * ws, rz: 0.125 * ws, roundness: 0.65 }
          ],
          6,
          20,
          false
        )
      ]),
      0.24
    );
    // 20-station muscular teardrop quad & smooth patella/knee emerging cleanly inside the flared shorts (~35 mm radial clearance!)
    const quadStations = resampleAnatomicalStations(
      [
        { pos: [0, -thighLen * 0.42, 0], rx: 0.080 * ws, rz: 0.085 * ws, zOffset: 0.002 * hs },
        { pos: [sgn * 0.003 * ws, -thighLen * 0.64, 0.004 * hs], rx: 0.078 * ws, rz: 0.083 * ws, zOffset: 0.005 * hs },
        { pos: [0, -thighLen * 0.84, 0.006 * hs], rx: 0.068 * ws, rz: 0.072 * ws, zOffset: 0.005 * hs },
        { pos: [0, -thighLen - 0.006 * hs, 0.005 * hs], rx: 0.056 * ws, rz: 0.060 * ws, zOffset: 0.003 * hs }
      ],
      20
    );
    const quadAndKneeSkin = bakeMeshCavityAO(
      taubinSmoothMesh(
        subdivideSmoothMesh(
          sculptAnatomicalLimbMesh(quadStations, { ringPoints: 18, capEnds: true, muscleBiasZ: 0.005 * hs, peakT: 0.35 }),
          1,
          0.42
        ),
        4
      ),
      0.24
    );
    return multiNode(
      `${id}-thigh-${side}-mesh`,
      [
        { mesh: shortsLegMesh, material: shortsMat },
        { mesh: shortsSideAndCuffTrim, material: matteTrimMat },
        { mesh: quadAndKneeSkin, material: skinMat }
      ],
      { castShadow: false, receiveShadow: true }
    );
  };

  const buildCalfAndSneakerNode = (side: "l" | "r"): AuraNodeBuilder<AuraSceneNode> => {
    const sgn = side === "l" ? 1 : -1;
    const calfSpec = memoizeGeometry(
      `hoops:calfShoe:v4:${buildTag}:${side}:${skinHex}:${socksHex}:${kit.jersey}:${trimHex}:${shoeUpperHex}`,
      () => {
        const sockTopY = -shinLen * 0.52;
        // 20-station sculpted gastrocnemius calf + Achilles taper (zero knee sphere!)
        const calfStations = resampleAnatomicalStations(
          [
            { pos: [0, 0.014 * hs, 0.003 * hs], rx: 0.055 * ws, rz: 0.059 * ws, zOffset: 0.002 * hs },
            { pos: [-sgn * 0.002 * ws, -shinLen * 0.22, -0.006 * hs], rx: 0.066 * ws, rz: 0.072 * ws, zOffset: -0.006 * hs },
            { pos: [0, -shinLen * 0.38, -0.005 * hs], rx: 0.059 * ws, rz: 0.064 * ws, zOffset: -0.004 * hs },
            { pos: [0, sockTopY - 0.018 * hs, 0], rx: 0.048 * ws, rz: 0.052 * ws, zOffset: 0 }
          ],
          20
        );
        const calfSkin = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(calfStations, { ringPoints: 18, capEnds: true, muscleBiasZ: -0.005 * hs, peakT: 0.32 }),
            1,
            0.42
          ),
          4
        );
        // 18-station ribbed athletic crew sock (+4 mm proud cuff welt + twin varsity stripes)
        const sockStations = resampleAnatomicalStations(
          [
            { pos: [0, sockTopY + 0.006 * hs, 0], rx: 0.055 * ws, rz: 0.059 * ws },
            { pos: [0, -shinLen * 0.68, 0], rx: 0.048 * ws, rz: 0.052 * ws },
            { pos: [0, -shinLen * 0.88, 0], rx: 0.044 * ws, rz: 0.048 * ws },
            { pos: [0, -shinLen, 0], rx: 0.043 * ws, rz: 0.047 * ws }
          ],
          18
        );
        const crewSock = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(sockStations, { ringPoints: 18, capEnds: true }),
            1,
            0.42
          ),
          4
        );
        const sockStripes = combineRaw([
          loftResampledSuper(
            [
              { y: sockTopY - 0.018 * hs, rx: 0.057 * ws, rz: 0.061 * ws, roundness: 0.76 },
              { y: sockTopY - 0.004 * hs, rx: 0.057 * ws, rz: 0.061 * ws, roundness: 0.76 }
            ],
            5,
            18,
            false
          ),
          loftResampledSuper(
            [
              { y: sockTopY - 0.042 * hs, rx: 0.056 * ws, rz: 0.060 * ws, roundness: 0.76 },
              { y: sockTopY - 0.030 * hs, rx: 0.056 * ws, rz: 0.060 * ws, roundness: 0.76 }
            ],
            5,
            18,
            false
          )
        ]);
        const shoe = buildHighTopSneakerParts(hs, ws, -shinLen);
        const merged = bakeMeshCavityAO(
          combineRaw([
            paintMeshColors(calfSkin, skinHex),
            paintMeshColors(crewSock, socksHex),
            paintMeshColors(combineRaw([sockStripes, shoe.lacesAndTongue]), trimHex),
            paintMeshColors(shoe.upperBody, shoeUpperHex),
            paintMeshColors(shoe.overlayTrim, kit.jersey),
            paintMeshColors(shoe.midsole, "#f8fafc"),
            paintMeshColors(shoe.outsole, "#111827")
          ]),
          0.24
        );
        return mergeRawMeshes([merged]);
      }
    );
    return geometry.custom(calfSpec, {
      name: `${id}-calf-${side}-mesh`,
      material: material.physical({ color: "#fcfdff", roughness: 0.58, metalness: 0, clearcoat: 0, envMapIntensity: 0.10 }),
      castShadow: false,
      receiveShadow: true
    }) as unknown as AuraNodeBuilder<AuraSceneNode>;
  };

  const forearmL = attachRt(
    group(`${id}-forearm-l`, [buildForearmAndHandNode("l", false)], { position: [0, -upperLen, 0] }),
    `${id}-forearm-l`,
    runtimeFactory
  );
  const forearmR = attachRt(
    group(`${id}-forearm-r`, [buildForearmAndHandNode("r", wearsShootingSleeve)], { position: [0, -upperLen, 0] }),
    `${id}-forearm-r`,
    runtimeFactory
  );
  const armL = attachRt(
    group(`${id}-arm-l`, [buildUpperArmNode("l", false), forearmL], { position: [shoulderX, shoulderOffY, 0] }),
    `${id}-arm-l`,
    runtimeFactory
  );
  const armR = attachRt(
    group(`${id}-arm-r`, [buildUpperArmNode("r", wearsShootingSleeve), forearmR], { position: [-shoulderX, shoulderOffY, 0] }),
    `${id}-arm-r`,
    runtimeFactory
  );
  const headGroup = attachRt(
    group(`${id}-head`, [headMeshNode], { position: [0, headOffY, 0] }),
    `${id}-head`,
    runtimeFactory
  );
  const chestGroup = attachRt(
    group(`${id}-chest`, [chestMeshNode, headGroup, armL, armR], { position: [0, chestOffY, 0] }),
    `${id}-chest`,
    runtimeFactory
  );
  const spineGroup = attachRt(
    group(`${id}-spine`, [spineMeshNode, chestGroup], { position: [0, spineOffY, 0] }),
    `${id}-spine`,
    runtimeFactory
  );

  // Runtime pose groups `${id}-shoe-l` and `${id}-shoe-r` preserved for full 14-joint rig parity
  const shoeL = attachRt(
    group(`${id}-shoe-l`, [], { position: [0, -shinLen, 0] }),
    `${id}-shoe-l`,
    runtimeFactory
  );
  const shoeR = attachRt(
    group(`${id}-shoe-r`, [], { position: [0, -shinLen, 0] }),
    `${id}-shoe-r`,
    runtimeFactory
  );
  const calfL = attachRt(
    group(`${id}-calf-l`, [buildCalfAndSneakerNode("l"), shoeL], { position: [0, -thighLen, 0] }),
    `${id}-calf-l`,
    runtimeFactory
  );
  const calfR = attachRt(
    group(`${id}-calf-r`, [buildCalfAndSneakerNode("r"), shoeR], { position: [0, -thighLen, 0] }),
    `${id}-calf-r`,
    runtimeFactory
  );
  const legL = attachRt(
    group(`${id}-leg-l`, [buildThighNode("l"), calfL], { position: [hipX, hipOffY, 0] }),
    `${id}-leg-l`,
    runtimeFactory
  );
  const legR = attachRt(
    group(`${id}-leg-r`, [buildThighNode("r"), calfR], { position: [-hipX, hipOffY, 0] }),
    `${id}-leg-r`,
    runtimeFactory
  );

  const hipsGroup = attachRt(
    group(`${id}-hips`, [hipsMeshNode, spineGroup, legL, legR], { position: [0, hipsBindY, 0] }),
    `${id}-hips`,
    runtimeFactory
  );

  return attachRt(
    group(id, [hipsGroup], { position }),
    id,
    runtimeFactory
  );
}

/* -------------------------------------------------------------------------- */
/* Stateless "ZYX" Pose Solver & Forward Kinematics for Hoops Athletes        */
/* -------------------------------------------------------------------------- */

const Q_ID: GripQuat = [0, 0, 0, 1];
const qEulerXYZ = (rx: number, ry: number, rz: number): GripQuat =>
  gripQMul(gripQAxis([0, 0, 1], rz), gripQMul(gripQAxis([0, 1, 0], ry), gripQAxis([1, 0, 0], rx)));

const addV3 = (a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2]
];

function solveTwoBoneArmQuats(
  chestRot: GripQuat,
  shoulder: readonly [number, number, number],
  palmTarget: readonly [number, number, number],
  upperLen: number,
  foreLen: number,
  forePalmLocal: readonly [number, number, number],
  pole: readonly [number, number, number]
): {
  readonly upperLocal: GripQuat;
  readonly foreLocal: GripQuat;
  readonly elbowActor: [number, number, number];
  readonly palmActor: [number, number, number];
} {
  const dx = palmTarget[0] - shoulder[0];
  const dy = palmTarget[1] - shoulder[1];
  const dz = palmTarget[2] - shoulder[2];
  const raw = Math.hypot(dx, dy, dz) || 1e-6;
  const foreSpan = Math.hypot(forePalmLocal[0], forePalmLocal[1], forePalmLocal[2]) || foreLen;
  const dist = Math.max(1e-4, Math.min(upperLen + foreSpan - 1e-4, raw));
  const ux = dx / raw;
  const uy = dy / raw;
  const uz = dz / raw;
  const a = (upperLen * upperLen - foreSpan * foreSpan + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, upperLen * upperLen - a * a));
  let px = pole[0], py = pole[1], pz = pole[2];
  const pd = px * ux + py * uy + pz * uz;
  px -= ux * pd;
  py -= uy * pd;
  pz -= uz * pd;
  const pl = Math.hypot(px, py, pz) || 1;
  const elbowActor: [number, number, number] = [
    shoulder[0] + ux * a + (px / pl) * h,
    shoulder[1] + uy * a + (py / pl) * h,
    shoulder[2] + uz * a + (pz / pl) * h
  ];
  const clampedTarget: [number, number, number] = [
    shoulder[0] + ux * dist,
    shoulder[1] + uy * dist,
    shoulder[2] + uz * dist
  ];
  const upperDir = gripUnit([elbowActor[0] - shoulder[0], elbowActor[1] - shoulder[1], elbowActor[2] - shoulder[2]]);
  const foreDir = gripUnit([clampedTarget[0] - elbowActor[0], clampedTarget[1] - elbowActor[1], clampedTarget[2] - elbowActor[2]]);
  const foreBindDir = gripUnit([forePalmLocal[0], forePalmLocal[1], forePalmLocal[2]]);
  const upperWorld = gripQFromTo([0, -1, 0], upperDir);
  const foreWorld = gripQFromTo(foreBindDir, foreDir);
  const upperLocal = gripQMul(gripQConj(chestRot), upperWorld);
  const foreLocal = gripQMul(gripQConj(upperWorld), foreWorld);
  const palmActor = addV3(elbowActor, gripQRot(foreWorld, [forePalmLocal[0], forePalmLocal[1], forePalmLocal[2]]));
  return { upperLocal, foreLocal, elbowActor, palmActor };
}

export interface HoopsAthletePoseInput {
  readonly id?: string;
  readonly big?: boolean;
  readonly clip: string;
  readonly time: number;
  readonly speed: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly stanceNow?: boolean;
  readonly dribbleNow?: boolean;
  readonly checkHold?: boolean;
  readonly carryNow?: boolean;
  readonly dribbleCycleT?: number;
  readonly idleHandDrop?: number;
  readonly qaLean?: number;
  readonly shooting?: boolean;
  readonly shotMeterT?: number;
  readonly dunkT?: number;
  readonly dunkKind?: string;
  readonly jumpT?: number;
  readonly stumble?: number;
  /** Optional head-look override quaternion `[x, y, z, w]` in chest-local space. */
  readonly headLookLocalQuat?: GripQuat;
}

export interface HoopsAthletePoseResult {
  readonly hipsPos: [number, number, number];
  readonly rotations: Readonly<Record<HoopsAthleteJointSuffix, [number, number, number]>>;
  readonly shoulderY: number;
  readonly shoulderRWorld: [number, number, number];
  readonly palmRWorld: [number, number, number];
  readonly palmLWorld: [number, number, number];
  readonly checkAimPalmWorld: [number, number, number];
  readonly elbowRWorld: [number, number, number];
  readonly hipsWorld: [number, number, number];
  readonly footLActor: [number, number, number];
  readonly footRActor: [number, number, number];
  readonly footLWorld: [number, number, number];
  readonly footRWorld: [number, number, number];
  /** Head position in `[x, y - 0.96, z]` frame expected by `headLookAngles` + `worldToActor`. */
  readonly headLookSocketPos: [number, number, number];
  readonly chestActorQuat: GripQuat;
}

export interface RuntimePoseNodeLike {
  setPosition?(x: number, y: number, z: number): unknown;
  setRotation?(rx: number, ry: number, rz: number): unknown;
}

/**
 * Pure stateless pose & forward-kinematics solver for an articulated streetball athlete.
 * Computes `"ZYX"` Euler angles for all 14 joints plus exact world/actor hand, shoulder, head, and foot coordinates.
 */
export function computeHoopsAthleteJointPose(rawInput: HoopsAthletePoseInput): HoopsAthletePoseResult {
  const input = {
    id: rawInput.id ?? "p0",
    big: rawInput.big ?? false,
    clip: rawInput.clip,
    time: rawInput.time,
    speed: rawInput.speed,
    x: rawInput.x,
    y: rawInput.y,
    z: rawInput.z,
    yaw: rawInput.yaw,
    stanceNow: rawInput.stanceNow ?? false,
    dribbleNow: rawInput.dribbleNow ?? false,
    checkHold: rawInput.checkHold ?? false,
    carryNow: rawInput.carryNow ?? false,
    dribbleCycleT: rawInput.dribbleCycleT ?? 0,
    idleHandDrop: rawInput.idleHandDrop ?? 0.53,
    qaLean: rawInput.qaLean,
    shooting: rawInput.shooting ?? false,
    shotMeterT: rawInput.shotMeterT ?? 0,
    dunkT: rawInput.dunkT ?? 0,
    dunkKind: rawInput.dunkKind ?? "POWER JAM",
    jumpT: rawInput.jumpT ?? 0,
    stumble: rawInput.stumble ?? 0,
    headLookLocalQuat: rawInput.headLookLocalQuat
  };
  const hs = (input.big ? HOOPS_BIG_HEIGHT : HOOPS_GUARD_HEIGHT) / 1.748;
  const ws = (input.big ? 1.095 : 1.0) * hs;

  const hipsBindY = 0.96 * hs;
  const spineOff: [number, number, number] = [0, 0.08 * hs, 0];
  const chestOff: [number, number, number] = [0, 0.16 * hs, 0];
  const headOff: [number, number, number] = [0, 0.30 * hs, 0];
  const shoulderOffL: [number, number, number] = [0.205 * ws, 0.23 * hs, 0];
  const shoulderOffR: [number, number, number] = [-0.205 * ws, 0.23 * hs, 0];
  const upperLen = 0.255 * hs;
  const foreLen = 0.300 * hs;
  const forePalmLocal: [number, number, number] = [0, -foreLen, 0.03 * hs];
  const hipOffL: [number, number, number] = [0.105 * ws, -0.05 * hs, 0];
  const hipOffR: [number, number, number] = [-0.105 * ws, -0.05 * hs, 0];
  const thighLen = 0.43 * hs;
  const shinLen = 0.42 * hs;

  let hipsPos: [number, number, number] = [0, hipsBindY, 0];
  let qHips: GripQuat = Q_ID;
  let qSpine: GripQuat = Q_ID;
  let qChest: GripQuat = Q_ID;
  let qHead: GripQuat = Q_ID;
  let qArmL: GripQuat = Q_ID;
  let qForeL: GripQuat = Q_ID;
  let qArmR: GripQuat = Q_ID;
  let qForeR: GripQuat = Q_ID;
  let qLegL: GripQuat = Q_ID;
  let qCalfL: GripQuat = Q_ID;
  let qShoeL: GripQuat = Q_ID;
  let qLegR: GripQuat = Q_ID;
  let qCalfR: GripQuat = Q_ID;
  let qShoeR: GripQuat = Q_ID;

  // Helper replicating dribbleCycleY effort & palmY without circular imports
  const dribbleEval = (phaseRaw: number, shoulderWorldY: number, moving: boolean) => {
    const t = ((phaseRaw % 1) + 1) % 1;
    const effort = Math.pow(Math.sin(Math.min(1, t / 0.66) * Math.PI), 1.15);
    const topY = Math.max(0.76, Math.min(1.06, shoulderWorldY - (moving ? 0.46 : 0.42)));
    const lowY = moving ? 0.52 : 0.44;
    let palmY: number;
    if (t < 0.56) {
      const k = t / 0.56;
      const e = k * k * (3 - 2 * k);
      palmY = topY - (topY - lowY) * e;
    } else {
      const k = (t - 0.56) / 0.44;
      const e = k * k * (3 - 2 * k);
      palmY = lowY + (topY - lowY) * e;
    }
    return { effort, palmY };
  };

  if (input.dunkT > 0) {
    // High-flying dunk packages: POWER JAM, WINDMILL, 360, LOB OOP
    const u = Math.max(0, Math.min(1, input.dunkT / 0.62));
    const slam = u < 0.58 ? -u / 0.58 : (u - 0.58) / 0.42; // -1 cocked back -> +1 rim flush
    hipsPos = [0, hipsBindY - 0.04 * hs, 0];
    qSpine = qEulerXYZ(slam * 0.24, 0, 0);
    qChest = qEulerXYZ(slam * 0.22, 0, 0);
    qHead = qEulerXYZ(-0.22 - slam * 0.14, 0, 0);
    qLegL = qEulerXYZ(-0.55 + u * 0.25, 0, 0.08);
    qCalfL = qEulerXYZ(0.95 - u * 0.35, 0, 0);
    qShoeL = qEulerXYZ(0.28, 0, 0);
    qLegR = qEulerXYZ(-0.25 - u * 0.2, 0, -0.08);
    qCalfR = qEulerXYZ(0.62 + u * 0.2, 0, 0);
    qShoeR = qEulerXYZ(0.32, 0, 0);

    if (input.dunkKind === "WINDMILL") {
      const ang = u * Math.PI * 2;
      qArmR = qEulerXYZ(-1.55 - Math.cos(ang) * 1.25, 0, -0.35 - Math.sin(ang) * 0.3);
      qForeR = qEulerXYZ(-0.35, 0, 0);
      qArmL = qEulerXYZ(-0.7, 0, 0.38);
      qForeL = qEulerXYZ(-0.75, 0, 0);
    } else if (input.dunkKind === "360") {
      const flush = Math.max(0, (u - 0.52) / 0.48);
      qArmR = qEulerXYZ(-0.85 - flush * 1.95, 0.25 * (1 - flush), -0.18);
      qForeR = qEulerXYZ(-1.05 * (1 - flush) - 0.25, 0, 0);
      qArmL = qEulerXYZ(-0.75 - flush * 0.5, -0.22, 0.28);
      qForeL = qEulerXYZ(-0.85, 0, 0);
    } else {
      // Two-hand POWER JAM / LOB OOP overhead cock-back -> rim slam
      const reach = -2.35 + slam * 0.55;
      qArmR = qEulerXYZ(reach, 0.18, -0.12);
      qForeR = qEulerXYZ(-0.42 + slam * 0.28, 0, 0);
      qArmL = qEulerXYZ(reach, -0.18, 0.12);
      qForeL = qEulerXYZ(-0.42 + slam * 0.28, 0, 0);
    }
  } else if (input.shooting || input.clip === "Shoot" || input.clip === "Load") {
    // Jump-shot gather -> set-point lift
    const g = Math.max(0, Math.min(1, input.shotMeterT / 0.72));
    const dip = (1 - g) * 0.16;
    hipsPos = [0, hipsBindY - dip * hs, 0];
    qSpine = qEulerXYZ(0.12 * (1 - g) - 0.04 * g, 0, 0);
    qChest = qEulerXYZ(0.08 * (1 - g) - 0.05 * g, -0.12, 0);
    qHead = qEulerXYZ(-0.24 - 0.12 * g, 0.08, 0);
    // Shooting right arm lifts from pocket (-0.95) to forehead set-point (-2.05) with tucked elbow
    qArmR = qEulerXYZ(-0.95 - 1.12 * g, 0.14, -0.06);
    qForeR = qEulerXYZ(-1.35 + 0.35 * g, 0, 0);
    // Guide left hand cradles side of the basketball
    qArmL = qEulerXYZ(-0.88 - 0.92 * g, -0.32, 0.16);
    qForeL = qEulerXYZ(-1.12 + 0.24 * g, 0, 0);
    const knee = (1 - g) * 0.52 + 0.14;
    qLegL = qEulerXYZ(-knee * 0.55, 0, 0.04);
    qCalfL = qEulerXYZ(knee, 0, 0);
    qShoeL = qEulerXYZ(-knee * 0.35 + g * 0.24, 0, 0);
    qLegR = qEulerXYZ(-knee * 0.58, 0, -0.04);
    qCalfR = qEulerXYZ(knee * 1.04, 0, 0);
    qShoeR = qEulerXYZ(-knee * 0.35 + g * 0.26, 0, 0);
  } else if (input.clip === "Release" || input.clip === "FollowThrough") {
    // Classic high gooseneck jump-shot release ("hand in the cookie jar")
    const follow = input.clip === "FollowThrough" ? 1 : 0.65;
    hipsPos = [0, hipsBindY, 0];
    qSpine = qEulerXYZ(-0.04, 0, 0);
    qChest = qEulerXYZ(-0.05, -0.1, 0);
    qHead = qEulerXYZ(-0.28, 0.06, 0);
    qArmR = qEulerXYZ(-2.48 - 0.12 * follow, 0.08, -0.06);
    qForeR = qEulerXYZ(-0.22 + 0.14 * follow, 0, 0);
    qArmL = qEulerXYZ(-1.62 + 0.25 * follow, -0.24, 0.22);
    qForeL = qEulerXYZ(-0.48, 0, 0);
    qLegL = qEulerXYZ(-0.1, 0, 0.04);
    qCalfL = qEulerXYZ(0.18, 0, 0);
    qShoeL = qEulerXYZ(0.16, 0, 0);
    qLegR = qEulerXYZ(-0.06, 0, -0.04);
    qCalfR = qEulerXYZ(0.14, 0, 0);
    qShoeR = qEulerXYZ(0.18, 0, 0);
  } else if (input.clip === "Contest") {
    // Vertical shot-block contest: right arm fully extended skyward, left arm guarding chest
    hipsPos = [0, hipsBindY, 0];
    qSpine = qEulerXYZ(-0.06, 0, 0);
    qChest = qEulerXYZ(-0.08, 0.12, 0);
    qHead = qEulerXYZ(-0.32, -0.08, 0);
    qArmR = qEulerXYZ(-2.82, 0.06, -0.08);
    qForeR = qEulerXYZ(-0.1, 0, 0);
    qArmL = qEulerXYZ(-0.72, -0.18, 0.3);
    qForeL = qEulerXYZ(-0.85, 0, 0);
    qLegL = qEulerXYZ(-0.22, 0, 0.07);
    qCalfL = qEulerXYZ(0.42, 0, 0);
    qShoeL = qEulerXYZ(0.24, 0, 0);
    qLegR = qEulerXYZ(-0.14, 0, -0.07);
    qCalfR = qEulerXYZ(0.32, 0, 0);
    qShoeR = qEulerXYZ(0.24, 0, 0);
  } else if (input.clip === "Punch_Jab" || input.clip === "Attack") {
    // Quick perimeter steal swipe / poke check
    hipsPos = [0, hipsBindY - 0.14 * hs, 0.06 * hs];
    qSpine = qEulerXYZ(0.24, -0.18, 0);
    qChest = qEulerXYZ(0.18, -0.24, 0);
    qHead = qEulerXYZ(-0.28, 0.32, 0);
    qArmR = qEulerXYZ(-1.38, 0.22, -0.14);
    qForeR = qEulerXYZ(-0.24, 0, 0);
    qArmL = qEulerXYZ(-0.42, -0.12, 0.34);
    qForeL = qEulerXYZ(-0.78, 0, 0);
    qLegL = qEulerXYZ(-0.54, 0, 0.1);
    qCalfL = qEulerXYZ(0.92, 0, 0);
    qShoeL = qEulerXYZ(-0.38, 0, 0);
    qLegR = qEulerXYZ(-0.28, 0, -0.1);
    qCalfR = qEulerXYZ(0.64, 0, 0);
    qShoeR = qEulerXYZ(-0.32, 0, 0);
  } else if (input.stumble > 0) {
    // Ankle-breaker crossover stumble wobble
    const wob = Math.sin(input.time * 16) * Math.min(1, input.stumble * 1.8);
    hipsPos = [wob * 0.06, hipsBindY - 0.18 * hs, -0.04 * hs];
    qHips = qEulerXYZ(0.08, wob * 0.18, wob * 0.12);
    qSpine = qEulerXYZ(0.22, -wob * 0.15, -wob * 0.18);
    qChest = qEulerXYZ(0.16, 0, -wob * 0.14);
    qHead = qEulerXYZ(-0.2, 0, wob * 0.1);
    qArmL = qEulerXYZ(-0.45, 0, 0.58 + wob * 0.25);
    qForeL = qEulerXYZ(-0.55, 0, 0);
    qArmR = qEulerXYZ(-0.45, 0, -0.58 + wob * 0.25);
    qForeR = qEulerXYZ(-0.55, 0, 0);
    qLegL = qEulerXYZ(-0.58, 0, 0.14);
    qCalfL = qEulerXYZ(1.06, 0, 0);
    qShoeL = qEulerXYZ(-0.48, 0, 0);
    qLegR = qEulerXYZ(-0.52, 0, -0.14);
    qCalfR = qEulerXYZ(0.98, 0, 0);
    qShoeR = qEulerXYZ(-0.46, 0, 0);
  } else if (input.stanceNow) {
    // Stationary athletic triple-threat / defensive ready / live pound dribble stance
    // First compute approximate shoulder height so pound-dribble crouch matches bounce effort
    const approxShoulderY = input.y + 1.39 * hs;
    const cyc0 = dribbleEval(input.dribbleCycleT, approxShoulderY, false);
    const crouch = input.dribbleNow && !input.checkHold ? cyc0.effort * 0.62 : 0.12;
    const breathe = Math.sin(input.time * 2.6 + (athleteSeedFromId(input.id) % 11)) * 0.012;
    hipsPos = [0, hipsBindY - 0.30 * crouch * hs + breathe, 0];
    qLegL = qEulerXYZ(-(0.208 + 0.78 * crouch), 0, 0.06);
    qCalfL = qEulerXYZ(0.276 + 1.44 * crouch, 0, 0);
    qShoeL = qEulerXYZ(-(0.07 + 0.66 * crouch), 0, 0);
    qLegR = qEulerXYZ(-(0.208 + 0.78 * crouch), 0, -0.06);
    qCalfR = qEulerXYZ(0.276 + 1.44 * crouch, 0, 0);
    qShoeR = qEulerXYZ(-(0.07 + 0.66 * crouch), 0, 0);

    if (input.dribbleNow) {
      const effort = input.checkHold ? 0 : cyc0.effort;
      const spineLean = input.checkHold ? 0.16 : 0.18 + 0.24 * effort;
      const chestLean = input.checkHold ? 0.10 : 0.14 + 0.20 * effort;
      qSpine = qEulerXYZ(spineLean, 0, 0);
      qChest = qEulerXYZ(chestLean, 0, 0);
      qHead = qEulerXYZ(-(spineLean + chestLean) * 0.58, 0, 0);
    } else {
      qSpine = qEulerXYZ(0.105, 0, 0);
      qChest = qEulerXYZ(0.07 + breathe * 0.8, 0, 0);
      qHead = qEulerXYZ(-0.122, 0, 0);
    }
  } else {
    // Locomotion gait (Walk_Loop / Run / Sprint_Loop), with optional driving carry dribble overlay
    const sprinting = input.clip === "Sprint_Loop" || input.speed > 5.4;
    const running = sprinting || input.clip === "Run" || input.speed > 2.2;
    const freq = sprinting ? 3.35 : running ? 2.65 : 1.75;
    const phase = input.time * freq * Math.PI * 2 + (athleteSeedFromId(input.id) % 7) * 0.45;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    const strideAmp = sprinting ? 0.76 : running ? 0.58 : 0.34;
    const liftAmp = sprinting ? 0.048 : running ? 0.036 : 0.018;
    const fwdLean = sprinting ? 0.22 : running ? 0.15 : 0.07;

    hipsPos = [0, hipsBindY - (running ? 0.045 : 0.015) * hs + Math.abs(c) * liftAmp * hs, 0];
    qHips = qEulerXYZ(0.04, -s * 0.09, c * 0.03);

    const kneeL = Math.max(0, -c) * (sprinting ? 1.22 : running ? 0.96 : 0.54) + 0.16;
    const kneeR = Math.max(0, c) * (sprinting ? 1.22 : running ? 0.96 : 0.54) + 0.16;
    qLegL = qEulerXYZ(s * strideAmp - 0.12, 0, 0.03);
    qCalfL = qEulerXYZ(kneeL, 0, 0);
    qShoeL = qEulerXYZ(-s * 0.24 - kneeL * 0.25, 0, 0);
    qLegR = qEulerXYZ(-s * strideAmp - 0.12, 0, -0.03);
    qCalfR = qEulerXYZ(kneeR, 0, 0);
    qShoeR = qEulerXYZ(s * 0.24 - kneeR * 0.25, 0, 0);

    if (input.carryNow) {
      const approxShoulderY = input.y + 1.36 * hs;
      const cycCarry = dribbleEval(input.dribbleCycleT, approxShoulderY, true);
      const leanScale = input.qaLean ?? 1;
      const spLean = (0.20 + 0.22 * cycCarry.effort) * leanScale;
      const chLean = (0.15 + 0.18 * cycCarry.effort) * leanScale;
      qSpine = qEulerXYZ(spLean, s * 0.07, 0);
      qChest = qEulerXYZ(chLean, s * 0.08, 0);
      qHead = qEulerXYZ(-(spLean + chLean) * 0.62, 0, 0);
    } else {
      qSpine = qEulerXYZ(fwdLean * 0.55, s * 0.1, 0);
      qChest = qEulerXYZ(fwdLean * 0.45, s * 0.12, 0);
      qHead = qEulerXYZ(-fwdLean * 0.75, -s * 0.08, 0);
      const armSwing = sprinting ? 0.78 : running ? 0.58 : 0.32;
      const elbowBend = sprinting ? -1.42 : running ? -1.16 : -0.52;
      qArmL = qEulerXYZ(-s * armSwing - 0.08, 0, 0.09);
      qForeL = qEulerXYZ(elbowBend - Math.max(0, s) * 0.25, 0, 0);
      qArmR = qEulerXYZ(s * armSwing - 0.08, 0, -0.09);
      qForeR = qEulerXYZ(elbowBend - Math.max(0, -s) * 0.25, 0, 0);
    }
  }

  // Forward kinematics up to Chest & Shoulders in actor-local space (actor origin at floor y = 0)
  const rHips = qHips;
  const pSpine = addV3(hipsPos, gripQRot(rHips, spineOff));
  const rSpine = gripQMul(rHips, qSpine);
  const pChest = addV3(pSpine, gripQRot(rSpine, chestOff));
  const rChest = gripQMul(rSpine, qChest);
  const pHead = addV3(pChest, gripQRot(rChest, headOff));
  const pShoulderL = addV3(pChest, gripQRot(rChest, shoulderOffL));
  const pShoulderR = addV3(pChest, gripQRot(rChest, shoulderOffR));
  const shoulderY = input.y + pShoulderR[1];

  let elbowRActor: [number, number, number];
  let palmRActor: [number, number, number];
  let palmLActor: [number, number, number];
  let checkAimPalmActor: [number, number, number];

  // Two-bone IK for stationary stance (idle relaxed arms, check hold, live pound dribble) and driving carry dribble
  if (input.stanceNow || input.carryNow) {
    const cyc = dribbleEval(input.dribbleCycleT, shoulderY, input.carryNow);
    const flare = input.dribbleNow || input.carryNow ? 0.22 : 0.06;
    const idleDropScaled = input.idleHandDrop * hs;
    const targetPalmR: [number, number, number] = input.checkHold
      ? [pShoulderR[0] - 0.06, pShoulderR[1] - 0.46 * hs, pShoulderR[2] + 0.20 * hs]
      : input.dribbleNow
        ? [pShoulderR[0] - 0.06, cyc.palmY - input.y, pShoulderR[2] + 0.14 * hs]
        : input.carryNow
          ? [pShoulderR[0] - 0.06, cyc.palmY - input.y, pShoulderR[2] + 0.12 * hs]
          : [pShoulderR[0] - 0.03, pShoulderR[1] - idleDropScaled, pShoulderR[2] + 0.03 * hs];
    const targetPalmL: [number, number, number] = input.checkHold
      ? [pShoulderL[0] - 0.04, pShoulderL[1] - 0.42 * hs, pShoulderL[2] + 0.10 * hs]
      : input.dribbleNow
        ? [pShoulderL[0] - 0.04, pShoulderL[1] - 0.34 * hs, pShoulderL[2] + 0.16 * hs]
        : input.carryNow
          ? [pShoulderL[0] + 0.04, pShoulderL[1] - 0.30 * hs, pShoulderL[2] + 0.22 * hs]
          : [pShoulderL[0] + 0.03, pShoulderL[1] - idleDropScaled, pShoulderL[2] + 0.03 * hs];

    const solvedR = solveTwoBoneArmQuats(
      rChest,
      pShoulderR,
      targetPalmR,
      upperLen,
      foreLen,
      forePalmLocal,
      [-flare, -1, input.dribbleNow || input.carryNow ? 0.06 : 0]
    );
    const solvedL = solveTwoBoneArmQuats(
      rChest,
      pShoulderL,
      targetPalmL,
      upperLen,
      foreLen,
      forePalmLocal,
      [input.carryNow ? 0.18 : flare, -1, 0]
    );
    qArmR = solvedR.upperLocal;
    qForeR = solvedR.foreLocal;
    qArmL = solvedL.upperLocal;
    qForeL = solvedL.foreLocal;
    elbowRActor = solvedR.elbowActor;
    palmRActor = solvedR.palmActor;
    palmLActor = solvedL.palmActor;
    checkAimPalmActor = input.checkHold
      ? [targetPalmR[0] - 0.05, targetPalmR[1] + 0.04, targetPalmR[2] + 0.02]
      : palmRActor;
  } else {
    const rUpperR = gripQMul(rChest, qArmR);
    elbowRActor = addV3(pShoulderR, gripQRot(rUpperR, [0, -upperLen, 0]));
    const rForeR = gripQMul(rUpperR, qForeR);
    palmRActor = addV3(elbowRActor, gripQRot(rForeR, forePalmLocal));

    const rUpperL = gripQMul(rChest, qArmL);
    const elbowLActor = addV3(pShoulderL, gripQRot(rUpperL, [0, -upperLen, 0]));
    const rForeL = gripQMul(rUpperL, qForeL);
    palmLActor = addV3(elbowLActor, gripQRot(rForeL, forePalmLocal));
    checkAimPalmActor = palmRActor;
  }

  if (input.headLookLocalQuat) {
    qHead = input.headLookLocalQuat;
  }

  // Foot forward kinematics in actor-local space (planted feet at y = 0)
  const pHipL = addV3(hipsPos, gripQRot(rHips, hipOffL));
  const rLegL = gripQMul(rHips, qLegL);
  const pKneeL = addV3(pHipL, gripQRot(rLegL, [0, -thighLen, 0]));
  const rCalfL = gripQMul(rLegL, qCalfL);
  const pAnkleL = addV3(pKneeL, gripQRot(rCalfL, [0, -shinLen, 0]));
  const rShoeL = gripQMul(rCalfL, qShoeL);
  const footLActor = addV3(pAnkleL, gripQRot(rShoeL, [0, -0.06 * hs, 0.04 * hs]));

  const pHipR = addV3(hipsPos, gripQRot(rHips, hipOffR));
  const rLegR = gripQMul(rHips, qLegR);
  const pKneeR = addV3(pHipR, gripQRot(rLegR, [0, -thighLen, 0]));
  const rCalfR = gripQMul(rLegR, qCalfR);
  const pAnkleR = addV3(pKneeR, gripQRot(rCalfR, [0, -shinLen, 0]));
  const rShoeR = gripQMul(rCalfR, qShoeR);
  const footRActor = addV3(pAnkleR, gripQRot(rShoeR, [0, -0.06 * hs, 0.04 * hs]));

  const cy = Math.cos(input.yaw);
  const sn = Math.sin(input.yaw);
  const toWorld = (p: readonly [number, number, number]): [number, number, number] => [
    input.x + cy * p[0] + sn * p[2],
    input.y + p[1],
    input.z - sn * p[0] + cy * p[2]
  ];

  const rotations: Record<HoopsAthleteJointSuffix, [number, number, number]> = {
    hips: gripQToEulerZYX(qHips),
    spine: gripQToEulerZYX(qSpine),
    chest: gripQToEulerZYX(qChest),
    head: gripQToEulerZYX(qHead),
    "arm-l": gripQToEulerZYX(qArmL),
    "forearm-l": gripQToEulerZYX(qForeL),
    "arm-r": gripQToEulerZYX(qArmR),
    "forearm-r": gripQToEulerZYX(qForeR),
    "leg-l": gripQToEulerZYX(qLegL),
    "calf-l": gripQToEulerZYX(qCalfL),
    "shoe-l": gripQToEulerZYX(qShoeL),
    "leg-r": gripQToEulerZYX(qLegR),
    "calf-r": gripQToEulerZYX(qCalfR),
    "shoe-r": gripQToEulerZYX(qShoeR)
  };

  return {
    hipsPos,
    rotations,
    shoulderY,
    shoulderRWorld: toWorld(pShoulderR),
    palmRWorld: toWorld(palmRActor),
    palmLWorld: toWorld(palmLActor),
    checkAimPalmWorld: toWorld(checkAimPalmActor),
    elbowRWorld: toWorld(elbowRActor),
    hipsWorld: toWorld(hipsPos),
    footLActor,
    footRActor,
    footLWorld: toWorld(footLActor),
    footRWorld: toWorld(footRActor),
    headLookSocketPos: [pHead[0], pHead[1] - 0.96, pHead[2]],
    chestActorQuat: rChest
  };
}

/**
 * Statelessly applies `"ZYX"` Euler joint rotations and hip height to a mounted Hoops Athlete rig,
 * returning exact forward-kinematics palm, shoulder, head, and foot coordinates for dribble & head-look.
 */
export function poseArticulatedHoopsAthlete(
  lookup: (nodeId: string) => RuntimePoseNodeLike | undefined,
  input: HoopsAthletePoseInput
): HoopsAthletePoseResult {
  const solved = computeHoopsAthleteJointPose(input);
  const hipsHandle = lookup(`${input.id}-hips`);
  hipsHandle?.setPosition?.(solved.hipsPos[0], solved.hipsPos[1], solved.hipsPos[2]);
  for (const suffix of HOOPS_ATHLETE_JOINT_SUFFIXES) {
    const handle = suffix === "hips" ? hipsHandle : lookup(`${input.id}-${suffix}`);
    const [rx, ry, rz] = solved.rotations[suffix];
    handle?.setRotation?.(rx, ry, rz);
  }
  return solved;
}

/* -------------------------------------------------------------------------- */
/* Seated Animated Courtside Fans (`crowd-live-0` .. `crowd-live-5`)          */
/* -------------------------------------------------------------------------- */

const SEATED_FAN_TOPS: readonly AuraColor[] = [
  "#e85d1a",
  "#1f7ab8",
  "#eab308",
  "#d63649",
  "#1f9d6b",
  "#6d4aff"
];
const SEATED_FAN_PANTS: readonly AuraColor[] = [
  "#1e293b",
  "#27272a",
  "#334155",
  "#1f2937",
  "#3b302a",
  "#1e3a5f"
];
const SEATED_FAN_CAPS: readonly AuraColor[] = [
  "#18181b",
  "#b91c1c",
  "#1d4ed8",
  "#d97706",
  "#0f766e",
  "#4338ca"
];

export interface SeatedFanBuildOptions {
  readonly id: string;
  readonly index: number;
  readonly variant: 0 | 1 | 2;
  readonly position: AuraVec3;
  readonly rotation: AuraVec3;
  readonly scale?: number;
  readonly omitLowerBody?: boolean;
  readonly runtimeFactory?: (nodeId: string) => unknown;
}

function buildSeatedFanLowerRaw(seatY: number): {
  readonly pelvAndLegs: RawMesh;
  readonly shoesUpper: RawMesh;
  readonly shoesSole: RawMesh;
} {
  const pelvAndLegs = combineRaw([
    loftSuper(
      [
        { y: seatY - 0.04, rx: 0.16, rz: 0.13, roundness: 0.65 },
        { y: seatY + 0.07, rx: 0.15, rz: 0.11, roundness: 0.7 }
      ],
      10,
      true
    ),
    ...([-0.095, 0.095] as const).map((lx) =>
      sculptHumanoidLimbMesh(
        [
          [lx, seatY + 0.01, 0.02, 0.064],
          [lx * 1.05, seatY - 0.01, 0.38, 0.056],
          [lx * 1.06, 0.05, 0.42, 0.046]
        ],
        8,
        0.08
      )
    )
  ]);
  const shoesUpper = combineRaw(
    ([-0.1, 0.1] as const).map((lx) => place(box(0.092, 0.062, 0.21, 0.018), [lx, 0.042, 0.47]))
  );
  const shoesSole = combineRaw(
    ([-0.1, 0.1] as const).map((lx) => place(box(0.096, 0.018, 0.22, 0.006), [lx, 0.009, 0.47]))
  );
  return { pelvAndLegs, shoesUpper, shoesSole };
}

/**
 * Batches all 6 seated live fans' static lower bodies (pelvis + seated thighs + shins + sneakers)
 * into a single coalesced `multiNode` group (`kind: "group"` -> 1 draw instead of 6!).
 */
export function buildBatchedSeatedFanLowerNode(
  transforms: readonly { readonly position: AuraVec3; readonly rotation: AuraVec3; readonly scale: number }[]
): AuraNodeBuilder<AuraSceneNode> {
  const seatY = 0.44;
  const unitLower = buildSeatedFanLowerRaw(seatY);
  const parts: { readonly mesh: RawMesh; readonly material: AuraMaterialSpec }[] = [];
  const shoeMat = material.sneakerMesh({ color: "#f1f5f9", roughness: 0.82 });
  const soleMat = material.blackRubber({ color: "#111827", roughness: 0.9 });
  const allShoes: RawMesh[] = [];
  const allSoles: RawMesh[] = [];

  transforms.forEach((t, index) => {
    const pos: V3 = [t.position[0], t.position[1], t.position[2]];
    const rot: V3 = [t.rotation[0], t.rotation[1], t.rotation[2]];
    const pantsColor = SEATED_FAN_PANTS[index % SEATED_FAN_PANTS.length]!;
    parts.push({
      mesh: place(unitLower.pelvAndLegs, pos, rot, t.scale),
      material: material.fabric({ color: pantsColor, roughness: 0.82, sheen: 0.1 })
    });
    allShoes.push(place(unitLower.shoesUpper, pos, rot, t.scale));
    allSoles.push(place(unitLower.shoesSole, pos, rot, t.scale));
  });
  parts.push({ mesh: combineRaw(allShoes), material: shoeMat });
  parts.push({ mesh: combineRaw(allSoles), material: soleMat });

  return multiNode("crowd-live-lower", parts, { castShadow: false, receiveShadow: true });
}

/**
 * Builds an articulated, multi-material seated front-row streetball spectator (`crowd-live-0..5`),
 * coalescing torso+head into 1 draw and each curved cheering arm into 1 draw (`3` draws/fan).
 */
export function buildArticulatedSeatedFanNode(
  options: SeatedFanBuildOptions
): AuraNodeBuilder<AuraSceneNode> {
  const { id, index, variant, position, rotation, scale = 1.0, omitLowerBody = false, runtimeFactory } = options;
  const topColor = SEATED_FAN_TOPS[index % SEATED_FAN_TOPS.length]!;
  const pantsColor = SEATED_FAN_PANTS[index % SEATED_FAN_PANTS.length]!;
  const capColor = SEATED_FAN_CAPS[index % SEATED_FAN_CAPS.length]!;
  const skinColor = HOOPS_SKIN_PALETTE[(index + variant) % HOOPS_SKIN_PALETTE.length]!;

  const hoodieMat = material.fabric({ color: topColor, roughness: 0.64, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.22, sheenColor: topColor });
  const denimMat = material.fabric({ color: pantsColor, roughness: 0.68, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.1 });
  const capMat = material.fabric({ color: capColor, roughness: 0.64, clearcoat: 0, envMapIntensity: 0.10, sheen: 0.18 });
  const skinMat = material.physical({ color: skinColor, roughness: 0.58, clearcoat: 0, envMapIntensity: 0.09 });
  const shoeMat = material.sneakerMesh({ color: "#f1f5f9", roughness: 0.66, clearcoat: 0, envMapIntensity: 0.11 });
  const soleMat = material.blackRubber({ color: "#111827", roughness: 0.78, clearcoat: 0, envMapIntensity: 0.08 });

  const seatY = 0.44;
  const lowerChildren: AuraNodeBuilder<AuraSceneNode>[] = [];
  if (!omitLowerBody) {
    const unitLower = buildSeatedFanLowerRaw(seatY);
    lowerChildren.push(
      multiNode(
        `${id}-lower-mesh`,
        [
          { mesh: unitLower.pelvAndLegs, material: denimMat },
          { mesh: unitLower.shoesUpper, material: shoeMat },
          { mesh: unitLower.shoesSole, material: soleMat }
        ],
        { castShadow: false, receiveShadow: true }
      )
    );
  }

  const torsoMesh = bakeMeshCavityAO(
    combineRaw([
      taubinSmoothMesh(
        subdivideSmoothMesh(
          sculptDrapedGarmentMesh(
            [
              { y: -0.02, rx: 0.145, rz: 0.105, folds: 5, foldAmp: 0.003, superellipseN: 2.12 },
              { y: 0.10, rx: 0.162, rz: 0.114, folds: 5, foldAmp: 0.0035, superellipseN: 2.18 },
              { y: 0.24, rx: 0.180, rz: 0.120, folds: 4, foldAmp: 0.0028, superellipseN: 2.28 },
              { y: 0.34, rx: 0.168, rz: 0.110, folds: 4, foldAmp: 0.0020, superellipseN: 2.22 },
              { y: 0.39, rx: 0.140, rz: 0.094, superellipseN: 2.12 }
            ],
            { ringPoints: 18, capEnds: true, smoothPasses: 4 }
          ),
          1,
          0.48
        ),
        3
      ),
      taubinSmoothMesh(place(latheMesh([[0.065, 0], [0.105, 0.015], [0.098, 0.055], [0.065, 0.05]], 14), [0, 0.365, -0.01]), 3)
    ]),
    0.24
  );

  const headOffY = 0.39;
  const fanHeadBase = memoizeRawMesh(`hoops:fanHeadSdf:${index % 3}`, () =>
    bakeMeshCavityAO(
      place(
        sculptOrganicSdfMesh({
          boundsMin: [-0.115, -0.035, -0.120],
          boundsMax: [0.115, 0.230, 0.125],
          resolution: [18, 20, 20],
          taubinIterations: 7,
          projectToIso: 0.94,
          evaluate: (x, y, z) => {
            const p: V3 = [x, y, z];
            const cranium = sdfEllipsoid(p, [0, 0.132, -0.002], [0.082, 0.088, 0.090]);
            const jaw = sdfEllipsoid(p, [0, 0.086, 0.018], [0.064 + (index % 3) * 0.002, 0.054, 0.066]);
            const nose = sdfCapsule(p, [0, 0.128, 0.076], [0, 0.104, 0.096], 0.011);
            const neck = sdfTaperedCapsule(p, [0, -0.022, 0], [0, 0.078, 0.004], 0.048, 0.045);
            let d = sdfSmoothUnion(cranium, jaw, 0.030);
            d = sdfSmoothUnion(d, nose, 0.012);
            return sdfSmoothUnion(d, neck, 0.024);
          }
        }),
        [0, headOffY, 0]
      ),
      0.20
    )
  );
  const headSkin = fanHeadBase;
  const headCap = bakeMeshCavityAO(
    place(
      combineRaw([
        subdivideSmoothMesh(
          loftResampledSuper(
            [
              { y: 0.132, rx: 0.089, rz: 0.095, cz: 0.004, roundness: 0.76 },
              { y: 0.168, rx: 0.084, rz: 0.090, cz: 0.004, roundness: 0.80 },
              { y: 0.200, rx: 0.056, rz: 0.062, cz: 0.002, roundness: 0.86 }
            ],
            14,
            16,
            true
          ),
          1,
          0.44
        ),
        ...(variant !== 2
          ? [place(subdivideSmoothMesh(box(0.132, 0.012, 0.078, 0.005), 1, 0.4), [0, 0.138, 0.096], [0.14, 0, 0])]
          : [])
      ]),
      [0, headOffY, 0]
    ),
    0.24
  );

  // Coalesce chest + head + cap into 1 single vertex-colored mesh (`castShadow: false`)
  const chestAndHeadMeshNode = multiNode(
    `${id}-chest-mesh`,
    [
      { mesh: torsoMesh, material: hoodieMat },
      { mesh: headSkin, material: skinMat },
      { mesh: headCap, material: capMat }
    ],
    { castShadow: false, receiveShadow: true }
  );

  const buildFanArm = (side: "l" | "r") => {
    const sgn = side === "l" ? -1 : 1;
    // Smooth pre-bent cheering/clapping arm + sculpted hand in 1 coalesced mesh!
    const armSleeve = bakeMeshCavityAO(
      sculptHumanoidLimbMesh(
        [
          [0, 0.01, 0, 0.048],
          [0, -0.12, 0.008, 0.044],
          [0, -0.22, 0.02, 0.039],
          [sgn * 0.01, -0.29, 0.085, 0.036],
          [sgn * 0.02, -0.35, 0.15, 0.032]
        ],
        12,
        0.12
      ),
      0.24
    );
    const hand = bakeMeshCavityAO(
      taubinSmoothMesh(
        sculptAnatomicalLimbMesh(
          [
            { pos: [sgn * 0.020, -0.345, 0.152], rx: 0.026, rz: 0.020 },
            { pos: [sgn * 0.024, -0.372, 0.180], rx: 0.032, rz: 0.022 },
            { pos: [sgn * 0.026, -0.398, 0.204], rx: 0.024, rz: 0.016 }
          ],
          { ringPoints: 10, capEnds: true }
        ),
        3
      ),
      0.24
    );
    const armMeshNode = multiNode(
      `${id}-upper-${side}-mesh`,
      [
        { mesh: armSleeve, material: hoodieMat },
        { mesh: hand, material: skinMat }
      ],
      { castShadow: false, receiveShadow: true }
    );
    const foreGroup = attachRt(group(`${id}-forearm-${side}`, [], { position: [0, -0.23, 0] }), `${id}-forearm-${side}`, runtimeFactory);
    return attachRt(
      group(`${id}-arm-${side}`, [armMeshNode, foreGroup], { position: [side === "l" ? 0.18 : -0.18, 0.32, 0] }),
      `${id}-arm-${side}`,
      runtimeFactory
    );
  };

  const fanHeadGroup = attachRt(group(`${id}-head`, [], { position: [0, headOffY, 0] }), `${id}-head`, runtimeFactory);
  const fanChestGroup = attachRt(
    group(`${id}-chest`, [chestAndHeadMeshNode, fanHeadGroup, buildFanArm("l"), buildFanArm("r")], { position: [0, seatY + 0.05, 0] }),
    `${id}-chest`,
    runtimeFactory
  );

  return attachRt(
    group(id, [...lowerChildren, fanChestGroup], { position, rotation, scale }),
    id,
    runtimeFactory
  );
}

/**
 * Statelessly animates a seated courtside fan (`sitClap`, `sitCheer`, `sitPump`) using `"ZYX"` Euler angles.
 */
export function poseArticulatedSeatedFan(
  lookup: (nodeId: string) => RuntimePoseNodeLike | undefined,
  id: string,
  index: number,
  clip: "sitClap" | "sitCheer" | "sitPump",
  time: number,
  speed = 1.0
): void {
  const t = time * speed + index * 1.17;
  let chestRot: [number, number, number];
  let headRot: [number, number, number];
  let armLRot: [number, number, number];
  let foreLRot: [number, number, number];
  let armRRot: [number, number, number];
  let foreRRot: [number, number, number];

  if (clip === "sitPump") {
    const pump = Math.sin(t * 7.2);
    chestRot = gripQToEulerZYX(qEulerXYZ(0.12 - Math.max(0, pump) * 0.08, Math.sin(t * 3.6) * 0.08, 0));
    headRot = gripQToEulerZYX(qEulerXYZ(-0.18 + pump * 0.08, Math.sin(t * 3.6) * 0.1, 0));
    armLRot = gripQToEulerZYX(qEulerXYZ(-2.35 - pump * 0.38, -0.14, 0.18));
    foreLRot = gripQToEulerZYX(qEulerXYZ(-0.45 + pump * 0.25, 0, 0));
    armRRot = gripQToEulerZYX(qEulerXYZ(-2.35 + pump * 0.38, 0.14, -0.18));
    foreRRot = gripQToEulerZYX(qEulerXYZ(-0.45 - pump * 0.25, 0, 0));
  } else if (clip === "sitCheer") {
    const wave = Math.sin(t * 4.4);
    chestRot = gripQToEulerZYX(qEulerXYZ(0.10 + Math.sin(t * 2.2) * 0.05, wave * 0.07, 0));
    headRot = gripQToEulerZYX(qEulerXYZ(-0.12, -wave * 0.12, 0));
    armLRot = gripQToEulerZYX(qEulerXYZ(-1.75 - wave * 0.28, -0.18, 0.24 + wave * 0.12));
    foreLRot = gripQToEulerZYX(qEulerXYZ(-0.55, 0, 0));
    armRRot = gripQToEulerZYX(qEulerXYZ(-1.75 + wave * 0.28, 0.18, -0.24 + wave * 0.12));
    foreRRot = gripQToEulerZYX(qEulerXYZ(-0.55, 0, 0));
  } else {
    // sitClap: rhythmic clapping in front of chest
    const clap = Math.abs(Math.sin(t * 5.6));
    chestRot = gripQToEulerZYX(qEulerXYZ(0.14 + clap * 0.03, 0, 0));
    headRot = gripQToEulerZYX(qEulerXYZ(-0.1 + clap * 0.06, Math.sin(t * 1.8) * 0.08, 0));
    armLRot = gripQToEulerZYX(qEulerXYZ(-0.92, -0.32 - (1 - clap) * 0.26, 0.12));
    foreLRot = gripQToEulerZYX(qEulerXYZ(-0.88, 0, -0.22));
    armRRot = gripQToEulerZYX(qEulerXYZ(-0.92, 0.32 + (1 - clap) * 0.26, -0.12));
    foreRRot = gripQToEulerZYX(qEulerXYZ(-0.88, 0, 0.22));
  }

  lookup(`${id}-chest`)?.setRotation?.(...chestRot);
  lookup(`${id}-head`)?.setRotation?.(...headRot);
  lookup(`${id}-arm-l`)?.setRotation?.(...armLRot);
  lookup(`${id}-forearm-l`)?.setRotation?.(...foreLRot);
  lookup(`${id}-arm-r`)?.setRotation?.(...armRRot);
  lookup(`${id}-forearm-r`)?.setRotation?.(...foreRRot);
}

