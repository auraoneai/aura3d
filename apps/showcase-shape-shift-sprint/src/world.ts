/**
 * Shape Shift Sprint world on `@aura3d/engine` 5.5.1 (WP-14 procedural multi-material overhaul):
 * - Studio hero IBL + 2-cascade 2048 shadowed sun key + cool sky rim fill (zero `lights.ambient`),
 * - Sculpted multi-material morph forms (`player-0..2`) + shape-gate portals (`gate-portal-0..9`),
 * - Procedural storybook castle sky-islands, toy-block gyro spires, fluted viaduct monolith stations & boost pads,
 * - Molded 3D cutout gates + bevelled collars + 4 sculpted 3D pickup medallions in `CORRIDOR_BOUNDS` batches,
 * - Iridescent thin-film Fresnel shield bubble + `createFlipbookAtlas("plasma")` morph/perfect shockwave +
 *   `effects.auroraRibbon`,
 * - Crisp studio post-processing (`contactShadows` + `ambientOcclusion` + `screenSpaceReflections` + `cinematicBloom` + `godRays`, zero `depthOfField`),
 * - 6 Milestone Toybox Worlds smoothly blended via dual-backend GLSL + WGSL uniforms.
 */
import { camera, effects, environments, geometry, group, lights, material, model, primitives, scene, sky, text, text3D, type AuraApp } from "@aura3d/engine";
import { createFlipbookAtlas } from "@aura3d/engine/game";
import { assets } from "./aura-assets.route";
import { MESHY_ASSETS } from "./meshy-assets";
import { labCameraOptions, readLabFlags } from "../../../examples/shared/lab-flags";
import {
  Batch,
  CORRIDOR_BOUNDS,
  GameRng,
  OPEN_BOUNDS,
  Slots,
  gradientSkyOptions,
  hexToLinear,
  scrollFrameZ,
  shadowSpec,
  type CustomSpec,
  type MeshData,
  type Rgb
} from "../../../examples/shared/runner-kit/index";
import { POOL, judgeRow, type Segment, type ShapeShiftSim, type Token, type WallRow } from "./sim";
import {
  LOOK,
  ROAD_LINEAR,
  SHAPE_LINEAR,
  SUN_DIRECTION,
  TOKEN_LINEAR,
  TOYBOX_WORLDS,
  WALL_LINEAR,
  sampleToyboxWorld
} from "./look";
import {
  BACKDROP_PIECES,
  PILLAR_COUNT,
  PILLAR_SPACING,
  PILLAR_STEP,
  PORTRAIT_CALM,
  RUNNER_GAP,
  SCENERY,
  SKIRT_DIMS,
  bubbleShieldSpec,
  contactSpec,
  crystalPickupSpec,
  WALL_FADE,
  dichroicGateSpec,
  driftSpec,
  hydroGlowSpec,
  liquidMetalPulseSpec,
  mergedCloudSeaGeometry,
  mergedParallaxLayersGeometry,
  backdropPose,
  morphPlasmaSpec,
  ringSpec,
  sceneryProgramSpecs,
  skirtMesh,
  toySkySpec,
  toyToonSpec,
  wallContactMesh
} from "./scenery";
import {
  WALL_DIMS,
  confettiMesh,
  groundQuad,
  mergeMeshes,
  playerBodyExtents,
  playerMesh,
  rimMesh,
  roadSegmentMesh,
  roadTones,
  sphereMesh,
  tokenMesh,
  wallCellMesh,
  wallHoleExtents
} from "./meshes";
import { shakeOffset, type CameraPose, type Shown } from "./presentation";
import { BREAKS_NODE, WallBreaks, breaksNode, roadBright } from "./breaks";
import { detectSplashTier } from "../../../examples/shared/liquid-splash";
import {
  buildBridgeViaductStationNode,
  buildFloatingPrismClustersNode,
  buildHorizonStadiumPylonsNode,
  buildMorphPlayerNode,
  MORPH_FOOT,
  buildIdolRivalAugerNode,
  buildIdolThrusterFanNode,
  buildShapeGatePortalNode
} from "./art/proceduralModels";

type SceneBuilder = ReturnType<typeof scene>;
type NodeHandle = ReturnType<AuraApp["nodes"]["require"]>;

const TRAIL_MAX = 24;
/** Gameplay surfaces stay crisp out to the fog start so approaching walls keep full contrast. */
const GAME_FOG_START = 115;
const CLOUD_MAX = 8;
const PLAYER_BASE_Y = [0.52, 0.34, 0.56] as const;
export const BATCH_IDS = ["road", "walls", "rims", "tokens", "particles", "clouds", "wall-contact"] as const;
export const PLAYER_IDS = ["player-0", "player-1", "player-2"] as const;

const MORPH_PLASMA_ATLAS = createFlipbookAtlas("plasma", [255, 236, 178]);
const MORPH_SPARKS_ATLAS = createFlipbookAtlas("sparks", [255, 224, 108]);
const MORPH_RIPPLE_ATLAS = createFlipbookAtlas("ripple", [132, 234, 255]);

/** Vertical XY billboard quad facing +Z toward the chase camera (for plasma flipbook bursts). */
function billboardQuad(w: number, h: number): MeshData {
  const x = w / 2, y = h / 2;
  return {
    positions: [-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3]
  };
}

/** One confetti-trail chip (presentation only). */
export interface TrailChip { life: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; color: number }

/**
 * Advance a live trail chip by `dt`; returns false once its life has run out. A chip whose life reaches exactly 0
 * (or below) must not be drawn: its scale would be 0 (or negative), and `Batch.place` divides normals by the scale,
 * so a zero scale writes NaN normals and the next `flush` throws `attribute "normal" update must contain finite values`.
 */
export function advanceTrailChip(chip: TrailChip, dt: number): boolean {
  chip.life -= dt;
  if (!(chip.life > 0)) return false;
  chip.x += chip.vx * dt;
  chip.y += chip.vy * dt;
  chip.z += chip.vz * dt;
  chip.vy -= 7 * dt;
  return true;
}

/** Draw scale of a live trail chip: shrinks over its last 0.3 s, never below a small positive floor. */
export function trailChipScale(life: number): number {
  return Math.max(1e-3, 0.12 * Math.min(1, life / 0.3));
}

export type PostMode = "lite" | "full" | "bloom" | "off";

export interface WorldOptions {
  readonly sim: ShapeShiftSim;
  readonly aspect: number;
  readonly post?: PostMode;
}

export interface WorldView {
  readonly shown?: Shown;
  readonly camera?: CameraPose;
  readonly reducedMotion?: boolean;
  readonly impactShake?: readonly [number, number, number];
  readonly impactRoll?: number;
  readonly impactFovDeg?: number;
  readonly burstTrigger?: "morph" | "perfect" | null;
}

export interface WorldRuntime {
  update(sim: ShapeShiftSim, aspect: number, view?: WorldView): void;
  warm(on: boolean): void;
  warmSingleLandmarks(): void;
  readonly nodeCount: number;
  readonly uploadedVertices: number;
}

export interface World {
  readonly scene: SceneBuilder;
  bind(app: AuraApp): WorldRuntime;
}

const dyn = (m: MeshData) => geometry.dynamic({
  positions: Float32Array.from(m.positions), normals: Float32Array.from(m.normals),
  uvs: Float32Array.from(m.uvs), indices: Uint32Array.from(m.indices)
});

const scaled = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
const TOKEN_VARIANT_INDEX: Record<Token["type"], number> = { morph: 0, wildcard: 1, shield: 2, x2: 3 };

/** Every distinct `material.custom` program the game draws with (for the GLSL compile & WGSL twin tests). */
export function allProgramSpecs(): readonly { readonly name: string; readonly spec: CustomSpec }[] {
  return [
    ...sceneryProgramSpecs(),
    { name: "rims", spec: toyToonSpec([1, 1, 1], { tone: true, rim: 0.34, clearcoat: 0.92, fogStart: GAME_FOG_START, runnerGap: true }) },
    { name: "bubble-shield", spec: bubbleShieldSpec(hexToLinear(LOOK.tokenColors.shield), 0.52) },
    { name: "hydro-glow", spec: hydroGlowSpec(hexToLinear("#38e8ff"), hexToLinear(LOOK.shapes[1]!), 0.62) },
    { name: "morph-plasma", spec: morphPlasmaSpec(MORPH_PLASMA_ATLAS) },
    { name: "ring-wildcard", spec: ringSpec(hexToLinear(LOOK.tokenColors.wildcard), 0.85) },
    { name: "shadow", spec: shadowSpec() }
  ];
}

/** Max dimension the Idol landmark GLBs were normalised to (`tools/idol/specs/shape-shift-sprint.json`). */
const IDOL_LANDMARK_DIM = { toyCastleIsland: 10, toyBlockTower: 26 } as const;
const IDOL_CASTLES = [assets.sssCastleIslandCream, assets.sssCastleIslandBlush, assets.sssCastleIslandMint] as const;

const idolLandmarkAsset = (kind: "toyCastleIsland" | "toyBlockTower", variant: number) =>
  kind === "toyCastleIsland" ? IDOL_CASTLES[variant % IDOL_CASTLES.length]! : assets.sssBlockTower;

function idolLandmarkNode(id: string, kind: "toyCastleIsland" | "toyBlockTower", size: number, variant: number) {
  const asset = idolLandmarkAsset(kind, variant);
  return group(id, [
    model(asset, { name: `${id}-idol`, scaleMode: "world", castShadow: false, receiveShadow: false }).scale(size / IDOL_LANDMARK_DIM[kind])
  ]).runtime({ id });
}

/**
 * The rival GLBs are normalised to the procedural pacers' 1.1 m length and grounded; the procedural pacers were centred
 * on the node origin (half-heights 0.15 / 0.24 m), so the GLB drops by that half-height.
 */
/**
 * Moving-part anchors in the rival group frame (nose toward -Z): the Idol drill's base (axis 0.17 m up the 0.57 m hull,
 * dropped by its 0.15 m half-height; base 0.30 m behind the 0.55 m nose) and the coupe's two thruster mouths.
 */
export const IDOL_RIVAL_PARTS = {
  auger: [0, 0.02, -0.3] as [number, number, number],
  fans: [[0.125, -0.125, 0.548], [-0.136, -0.123, 0.551]] as [number, number, number][]
} as const;
/** Auger / turbine spin (rad) at elapsed `t`; reduced motion keeps a slow turn. */
export function idolRivalSpin(t: number, reduced: boolean): { readonly auger: number; readonly fan: number } {
  return { auger: t * (reduced ? 1.2 : 9.5), fan: t * (reduced ? 1.5 : 14) };
}

/** Mascot stride phase in [-1, 1] at elapsed `t` (0 when not running or reduced motion). */
export function mascotStride(t: number, running: boolean, reduced: boolean): number {
  return running && !reduced ? Math.sin(t * 13.5) : 0;
}
/** Foot rest height per form: the morph mesh's base (computed once from the gameplay meshes). */
const MORPH_FOOT_BASE_Y = ([0, 1, 2] as const).map((i) => {
  const pos = playerMesh(i).positions;
  let min = Infinity;
  for (let k = 1; k < pos.length; k += 3) min = Math.min(min, pos[k]!);
  return min + MORPH_FOOT.y;
});

function idolRival(asset: typeof assets.sssRivalDrillBoat | typeof assets.sssRivalCoupe, id: string, halfHeight: number) {
  return model(asset, { name: `${id}-idol`, scaleMode: "world", castShadow: true, receiveShadow: false })
    .position(0, -halfHeight, 0).rotation(0, Math.PI, 0);
}

/** Metres at scale 1 that the ball of a shape change stands behind the runner in a portrait frame. */
export const MORPH_SHELL_BACK = 1.2;

/** Visual margin of the morph body inside its opening while it passes a wall row. */
export const GATE_FIT_MARGIN = 0.92;
/** Approach distance (m) over which the body eases from its running pose into the opening. */
export const GATE_DIVE_RAMP = 1.6;

/**
 * Passed-wall retract: once a row is behind the runner (between it and the raised chase camera), its rims sink into
 * the road while the wall fades out (`WALL_FADE`) at this many metres per metre travelled, so a just-cleared 3 m wall never hides the hero (real-GPU QA:
 * the cleared wall filled the lower half of the frame for ~0.4 s after every gate). Presentation only.
 */
export const WALL_RETRACT_PER_M = 2;

/**
 * View z over which a gate's pedestals, ice pylons and floor stencils flatten to the road, before the runner reaches them.
 * Dark against the pale clouds, they swept past the camera at every gate and flashed the near view (WCAG 2.3.1). They are flat
 * before the wall's outlines turn sharp (`WALL_SHARP`), so the two never add up.
 */
export const PORTAL_FOLD = { from: -26, gone: -18 } as const;
/** Height left, 1 to nearly 0. */
export function portalHeight(z: number): number {
  const t = Math.min(1, Math.max(0, (z - PORTAL_FOLD.from) / (PORTAL_FOLD.gone - PORTAL_FOLD.from)));
  return Math.max(0.001, 1 - t * t * (3 - 2 * t));
}

/**
 * The dark rims read best far off, where the runner picks a lane. Close by, three of them grow and sweep over the pale road at
 * every gate, so on the way in they turn to a brighter tone of their own hue. In 16 steps, 0 to 1.
 */
export const RIM_FADE = { from: -13, full: -6 } as const;
export const rimNear = (z: number): number => Math.round(16 * Math.min(1, Math.max(0, (z - RIM_FADE.from) / (RIM_FADE.full - RIM_FADE.from)))) / 16;
/**
 * Relative luminance of the red, gold and blue outline up to the choice: far enough from the pale wall that all three shapes read,
 * not only the runner's own. At one luminance for all, the blue triangle was almost the colour of the wall.
 */
export const RIM_BRIGHT = [0.9, 1.05, 0.55] as const;
export const RIM_NEAR = SHAPE_LINEAR.map((c, i) => roadBright(c as Rgb, RIM_BRIGHT[i]));
/** The rim of the runner's own shape, the one to aim for, keeps a stronger colour: one of three, so it stays under the flash limit. */
export const RIM_STRONG = [0.62, 0.75, 0.28] as const;
export const RIM_OWN = SHAPE_LINEAR.map((c, i) => roadBright(c as Rgb, RIM_STRONG[i]));
/**
 * Up to the choice every shape keeps the outline above. In the last metres, when it is too late to change lanes and the rims sweep
 * past the camera, they turn to these paler tones: that sweep is what flashes (WCAG 2.3.1). In 16 steps, 0 to 1.
 */
export const RIM_PASS = { from: -4.5, full: -2.5 } as const;
export const rimPassing = (z: number): number => Math.round(16 * Math.min(1, Math.max(0, (z - RIM_PASS.from) / (RIM_PASS.full - RIM_PASS.from)))) / 16;
export const RIM_NEAR_PASS = SHAPE_LINEAR.map((c) => roadBright(c as Rgb, 1.05));
export const RIM_OWN_PASS = SHAPE_LINEAR.map((c) => roadBright(c as Rgb, 0.75));
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Downward offset (m, <= 0) of a wall row whose front face is `behind` metres past the runner (`row.z - player.z`). */
export function wallRetractY(behind: number): number {
  const past = behind - WALL_DIMS.thickness;
  if (!(past > 0)) return 0;
  return -Math.min(WALL_DIMS.cellHeight + 0.2, past * WALL_RETRACT_PER_M);
}

/**
 * Culling bounds for the batches that live in the scrolling road frame (road, walls, contact, rims, tokens). Their
 * instances sit at `z - sim.scroll` under a node moved by `+scroll`, so local z runs off to -scroll: with the fixed
 * `CORRIDOR_BOUNDS` (local z >= -420) every one of them was frustum-culled after ~420 m and the gates turned invisible
 * while the sim kept scoring them (real-GPU full-run QA). The scrolling frame is unbounded, so these use `OPEN_BOUNDS`.
 */
export const SCROLL_BOUNDS = OPEN_BOUNDS;

/** Largest uniform body scale that fits the opening of the matching hole (`wallHoleExtents`), with `GATE_FIT_MARGIN`. */
export function gateFitScale(shapeIndex: number): number {
  const hole = wallHoleExtents(shapeIndex);
  const body = playerBodyExtents(shapeIndex);
  return GATE_FIT_MARGIN * Math.min(hole.halfWidth / body.halfWidth, (hole.top - hole.bottom) / (body.top - body.bottom));
}

/**
 * Gate dive (presentation only; the sim alone judges the fit): while the body overlaps a wall row in depth it is shrunk
 * to fit its own shape's opening and lifted to the opening's centre, so a fitting runner goes through the hole instead
 * of through the solid sill under it. `weight` is 1 while the body overlaps the wall slab and eases to 0 over
 * `GATE_DIVE_RAMP`; `scale` / `centerY` are the node's uniform scale and centre height inside the opening.
 */
export function gateDive(shapeIndex: number, scale: number, gateDist: number): { readonly weight: number; readonly scale: number; readonly centerY: number } {
  const hole = wallHoleExtents(shapeIndex);
  const body = playerBodyExtents(shapeIndex);
  const fit = Math.min(scale, gateFitScale(shapeIndex));
  const inner = WALL_DIMS.thickness / 2 + body.halfWidth * Math.max(scale, fit) + 0.05;
  const u = Math.min(1, Math.max(0, (gateDist - inner) / GATE_DIVE_RAMP));
  const weight = 1 - u * u * (3 - 2 * u);
  return { weight, scale: fit, centerY: (hole.bottom + hole.top) / 2 - ((body.bottom + body.top) / 2) * fit };
}

/** Whether the runner goes through `row` cleanly: the sim's verdict once resolved, its live judgement before. */
export function rowFits(row: WallRow, simNow: ShapeShiftSim): boolean {
  if (row.resolved) return row.matchedLane >= 0;
  return judgeRow(row.holes, simNow.o.laneOffset, simNow.o.shapeIndex, simNow.o.wildcardTimer > 0).fits;
}

/** Lane cell of `row` nearest the runner's centre `x` (the cell a hit strikes). */
export function nearestLaneIndex(row: WallRow, x: number): number {
  return judgeRow(row.holes, x, 0, false).laneIndex;
}

export function buildWorld(options: WorldOptions): World {
  const builder = scene()
    .background(LOOK.skyStops[LOOK.skyStops.length - 1]!.hex)
    .camera(camera.perspective({
      ...labCameraOptions(readLabFlags(), "reversed"),
      position: [0, 14, 17],
      target: [0, 0.55, -10],
      fov: 55,
      near: 0.1,
      far: 600
    }));

  // Blended overlays never cast shadows (prevents opaque shadow blocks / DEPTH_ALPHA_HASH_DEGRADED).
  const shadowFlags = (spec: CustomSpec, cast = false, receive = false) =>
    spec.transparent ? { castShadow: false, receiveShadow: false } : { castShadow: cast, receiveShadow: receive };

  const add = (id: string, mesh: MeshData, spec: CustomSpec, cast = false, receive = false): void => {
    builder.add(geometry.custom(dyn(mesh), { name: id, material: material.custom(spec), ...shadowFlags(spec, cast, receive) }).runtime({ id }));
  };
  const addBatch = (id: string, batch: Batch, spec: CustomSpec, cast = false, receive = false): void => {
    builder.add(geometry.custom(batch.geometry(), { name: id, material: material.custom(spec), ...shadowFlags(spec, cast, receive) }).runtime({ id }));
  };

  // 5.7.2 stylized sky.gradient via runner-kit `gradientSkyOptions` (haze + dither) alongside the v6.4.2 cosmic nebula sky dome.
  builder.add(
    sky.gradient({
      name: "sss-gradient-sky",
      ...gradientSkyOptions(LOOK.skyStops, { haze: { intensity: 0.18 }, dither: true })
    })
  );
  add("sky", sphereMesh(280, 32, 20), toySkySpec());
  builder.add(
    sky.nebula({
      name: "sss-cosmic-nebula",
      palette: "carina",
      milkyWay: 1.05,
      starDensity: 1.15,
      mode: "raymarched",
      seed: 6410
    }).scale(1.06)
  );

  // Aura3D 6.4.2 material.iceCrystal — crystalline speed-gate pylons flanking approaching gates & runway entrance.
  const icePylonMat = material.iceCrystal({
    crackDepth: 0.42,
    frostAmount: 0.34,
    subsurfaceColor: "#54e8ff",
    bubbles: 0.48,
    ior: 1.31
  });
  const iceRunwaySpots: readonly [number, number, number][] = [
    [-4.85, 1.85, -9.5],
    [4.85, 1.85, -9.5],
    [-4.85, 1.85, -24.5],
    [4.85, 1.85, -24.5]
  ];
  for (let i = 0; i < iceRunwaySpots.length; i++) {
    const sp = iceRunwaySpots[i]!;
    builder.add(
      group(`sss-ice-runway-${i}`, [
        primitives.cylinder({
          name: `sss-ice-runway-${i}-shaft`,
          size: [0.68, 3.2, 0.68],
          params: { radialSegments: 6 },
          position: [0, 0, 0],
          material: icePylonMat,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.cone({
          name: `sss-ice-runway-${i}-cap`,
          size: [0.84, 1.15, 0.84],
          params: { radialSegments: 6 },
          position: [0, 2.15, 0],
          material: icePylonMat,
          castShadow: false,
          receiveShadow: false
        })
      ]).position(sp[0], sp[1], sp[2]).runtime({ id: `sss-ice-runway-${i}` })
    );
  }
  for (const side of ["l", "r"] as const) {
    builder.add(
      group(`sss-gate-ice-pylon-${side}`, [
        primitives.cylinder({
          name: `sss-gate-ice-pylon-${side}-shaft`,
          size: [0.76, 3.5, 0.76],
          params: { radialSegments: 6 },
          material: icePylonMat,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.polyhedron({
          name: `sss-gate-ice-pylon-${side}-crest`,
          params: { variant: "octahedron", radius: 0.56, detail: 0 },
          position: [0, 2.35, 0],
          material: icePylonMat,
          castShadow: false,
          receiveShadow: false
        })
      ])
        .position(side === "l" ? -4.75 : 4.75, -50, -60)
        .runtime({ id: `sss-gate-ice-pylon-${side}` })
    );
  }

  // Aura3D 6.4.2 material.dissolve — dynamic shape-morph edge-burn aura shell driven by morph progress.
  builder.add(
    primitives.sphere({
      name: "sss-morph-dissolve-shell",
      size: 1.52,
      params: { widthSegments: 24, heightSegments: 16 },
      material: material.dissolve({
        progress: 0.0,
        mode: "noise",
        baseColor: "#54e8ff",
        edgeColor: "#ff6e2a",
        edgeWidth: 0.12,
        emberIntensity: 5.2,
        noiseScale: 5.5
      }),
      castShadow: false,
      receiveShadow: false
    })
      .position(0, -50, -60)
      .runtime({ id: "sss-morph-dissolve-shell" })
  );

  // Aura3D 6.4.2 forward-facing 3D sprint banner/speed readout backed by `text.gpu` + `reshape()` + SDF `text3D`.
  const sprintGpuBanner = text.gpu({
    content: "SPHERE  14 M/S  X1",
    backend: "slug",
    size: 1.05,
    color: "#ffe474",
    outlineColor: "#241840",
    align: "center",
    tabular: true,
    position: [0, 6.2, -26]
  });
  builder.add(
    text3D(sprintGpuBanner.layout.content, {
      name: "sss-sprint-banner",
      backend: "sdf",
      sdfGlyphAtlas: "shared",
      sdfOcclusion: "show",
      size: 0.92,
      depth: 0.02,
      material: material.emissive({
        color: "#ffe474",
        emissive: "#ffd24a",
        emissiveIntensity: 0.85,
        practical: true
      }),
      castShadow: false
    })
      .position(0, 6.2, -26)
      .runtime({ id: "sss-sprint-banner" })
  );

  // Aura3D 6.4.2 glowing hexagonal gate field accent + refractive gate-pass shockwave ring.
  const gateForceField = material.forceField({
    pattern: "hex",
    color: "#38e8ff",
    // Faint: it lights the whole wall and jumps to the next gate at every pass.
    opacity: 0.14,
    fresnelPower: 2.1,
    patternScale: 16,
    depthIntersect: false,
    rippleSpeed: 7.0,
    rippleDuration: 0.55
  });
  builder.add(
    primitives.plane({
      name: "sss-gate-field-accent",
      material: gateForceField,
      castShadow: false,
      receiveShadow: false
    })
      .position(0, -50, -60)
      .rotate(Math.PI / 2, 0, 0)
      .scale([8.6, 1, 3.2])
      .runtime({ id: "sss-gate-field-accent" })
  );
  const gateShockwave = effects.shockwave({
    name: "sss-gate-shockwave",
    origin: [0, -500, 0],
    // Hero sized: at 5.2 m it swept a bright ring over the whole near road at every gate (WCAG 2.3.1).
    maxRadius: 1.3,
    distortion: 0.36,
    duration: 0.46,
    ringWidth: 0.14,
    chromaticSplit: 0.22,
    tint: "#ffe066"
  });
  gateShockwave.update(1.0);
  const sssShockJson = gateShockwave.toJSON();
  const sssShockMat = sssShockJson.material?.kind === "custom" && sssShockJson.material.custom
    ? (() => {
        const swU = gateShockwave.shockwave.getUniforms();
        return {
          ...sssShockJson.material,
          custom: {
            ...sssShockJson.material.custom,
            uniforms: {
              ...sssShockJson.material.custom.uniforms,
              u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
              u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
            }
          }
        };
      })()
    : sssShockJson.material;
  builder.add({ ...sssShockJson, material: sssShockMat, frustumCulled: false, runtime: { id: "sss-gate-shockwave" } });

  // Studio hero IBL + single shadowed sun key with 5.7.2 `softness: 1.8` & corridor `shadow.fit` + cool sky rim fill.
  builder.add(environments.productHero({ name: "world-environment", intensity: 0.78, background: false }));
  builder.add(lights.directional({
    name: "sun-key",
    position: [SUN_DIRECTION[0] * 100, SUN_DIRECTION[1] * 100, SUN_DIRECTION[2] * 100],
    target: [0, 0, -8],
    intensity: 1.48,
    color: "#fff6e0",
    shadow: {
      cascades: 2,
      mapSize: 2048,
      maxDistance: 120,
      softness: 1.8,
      fit: { center: [0, 0, -14], extent: 16, depth: 46 }
    }
  }));
  builder.add(lights.directional({
    name: "sky-rim-fill",
    position: [-44, 34, -56],
    target: [0, 0, -10],
    intensity: 0.36,
    color: "#b8dcff"
  }));

  const road = new Batch(roadSegmentMesh(), POOL.segments, roadTones(), SCROLL_BOUNDS);
  // 6.4.2 uplift: glossy reflective clearcoat runway with sky Fresnel reflections & crisp bevel specular.
  addBatch("road", road, toyToonSpec(ROAD_LINEAR, { tone: true, rim: 0.08, clearcoat: 0.86, fogStart: GAME_FOG_START, receiveShadow: true, relief: [3, 2], reliefHeight: 0.025, runwayGloss: true }), false, true);
  add("road-skirt", skirtMesh(), toyToonSpec([1, 1, 1], {
    rim: 0.12, clearcoat: 0.28, fogStart: GAME_FOG_START, receiveShadow: true, stripes: [hexToLinear(SCENERY.coral), hexToLinear(SCENERY.cream), SKIRT_DIMS.period]
  }), false, true);

  const wallMeshes = [wallCellMesh(0), wallCellMesh(1), wallCellMesh(2)] as const;
  const walls = new Batch(wallMeshes[0], POOL.rows * 3, null, SCROLL_BOUNDS);
  // 6.4.2 uplift: refractive iridescent dichroic architectural glass panels keeping sphere/cube/cone cutouts instant to read.
  addBatch("walls", walls, dichroicGateSpec(WALL_LINEAR, GAME_FOG_START), false, true);

  const contact = new Batch(wallContactMesh(WALL_DIMS.cellWidth, 1.15), POOL.rows * 3, null, SCROLL_BOUNDS);
  addBatch("wall-contact", contact, contactSpec(0.08));

  const rimMeshes = [rimMesh(0), rimMesh(1), rimMesh(2)] as const;
  const rims = new Batch(rimMeshes[0], POOL.rows * 3, [1, 1, 1], SCROLL_BOUNDS);
  addBatch("rims", rims, toyToonSpec([1, 1, 1], { tone: true, rim: 0.34, clearcoat: 0.92, fogStart: GAME_FOG_START, runnerGap: true }), false, false);

  const tokenMeshes = [tokenMesh(0), tokenMesh(1), tokenMesh(2), tokenMesh(3)] as const;
  const tokens = new Batch(tokenMeshes[0], POOL.tokens, [1, 1, 1], SCROLL_BOUNDS);
  // 6.4.2 uplift: faceted dispersive crystal pickups catching prismatic rainbow rim & specular glints.
  addBatch("tokens", tokens, crystalPickupSpec(GAME_FOG_START), false, false);

  // Rotating iridescent opal mini-preview inside the nearest morph pickup ring showing the next target form.
  for (const sIdx of [0, 1, 2] as const) {
    const previewColor = LOOK.shapes[sIdx]!;
    const previewMat = material.opal({
      body: previewColor,
      scale: 5.5,
      flash: 0.85,
      seed: sIdx + 1
    });
    const prim =
      sIdx === 0 ? primitives.sphere({ name: `morph-preview-${sIdx}`, size: [0.34, 0.34, 0.34], material: previewMat, castShadow: false, receiveShadow: false })
      : sIdx === 1 ? primitives.roundedBox({ name: `morph-preview-${sIdx}`, size: [0.3, 0.3, 0.3], params: { radius: 0.05 }, material: previewMat, castShadow: false, receiveShadow: false })
      : primitives.cone({ name: `morph-preview-${sIdx}`, size: [0.34, 0.38, 0.34], params: { radius: 1 }, material: previewMat, castShadow: false, receiveShadow: false });
    builder.add(prim.position(0, -50, -60).runtime({ id: `morph-preview-${sIdx}` }));
  }

  // Meshy-6 3D sculpted vinyl-toy morph bots (`player-0` red sphere-bot, `player-1` yellow cube-bot, `player-2` blue cone-bot)
  const meshyBots = [MESHY_ASSETS.sssSphereBot, MESHY_ASSETS.sssCubeBot, MESHY_ASSETS.sssConeBot] as const;
  for (const i of [0, 1, 2] as const) {
    builder.add(
      group(`player-${i}`, [
        model(meshyBots[i], {
          name: `player-${i}-meshy`,
          targetHeight: 1.15,
          role: "primaryCharacter",
          castShadow: true,
          receiveShadow: true
        })
          .position(0, -0.52, 0)
          .rotate(0, Math.PI, 0),
        group(`player-${i}-foot-0`, []).runtime({ id: `player-${i}-foot-0` }),
        group(`player-${i}-foot-1`, []).runtime({ id: `player-${i}-foot-1` })
      ]).runtime({ id: `player-${i}` })
    );
  }

  // Flank rival morph pacers (`rival-0` Spiral Auger Drill-Boat, `rival-1` Plum Aero-Coupe)
  // Idol wow pass: Idol toy hover-craft GLBs (built facing +Z, turned to the pacers' -Z nose).
  // Spinning parts on the rigid Idol bodies (rotated every frame in update): the drill boat's auger and the coupe's two
  // rear thruster turbines, placed at the Idol mesh's drill / thruster centres (measured from the GLB, rival-group frame).
  builder.add(group("rival-0", [
    idolRival(assets.sssRivalDrillBoat, "rival-0", 0.15),
    buildIdolRivalAugerNode("rival-0-auger").position(...IDOL_RIVAL_PARTS.auger)
  ]).position(-5.15, -50, -60).runtime({ id: "rival-0" }));
  builder.add(group("rival-1", [
    idolRival(assets.sssRivalCoupe, "rival-1", 0.24),
    ...IDOL_RIVAL_PARTS.fans.map((p, i) => buildIdolThrusterFanNode(`rival-1-fan-${i}`).position(...p))
  ]).position(5.15, -50, -60).runtime({ id: "rival-1" }));

  // Sculpted multi-material shape-gate portals (`archwayVoussoirSlots` + `latticeTrussMesh` + 4 glowing shape stencils)
  for (let slot = 0; slot < POOL.rows; slot++) {
    builder.add(buildShapeGatePortalNode(`gate-portal-${slot}`, slot).position(0, -60, -80));
  }

  add("ball-shadow", groundQuad(2, 2), shadowSpec());
  add("hydro-glow", groundQuad(2.2, 2.5), hydroGlowSpec(hexToLinear("#38e8ff"), hexToLinear(LOOK.shapes[1]!), 0.62));
  add("shield", sphereMesh(1, 24, 16), bubbleShieldSpec(hexToLinear(LOOK.tokenColors.shield), 0.52));
  add("wildcard-ring", groundQuad(2.05, 2.05), ringSpec(hexToLinear(LOOK.tokenColors.wildcard), 0.88));
  add("morph-liquid-ring", groundQuad(1.7, 1.7), liquidMetalPulseSpec(SHAPE_LINEAR[0] as Rgb));
  add("morph-plasma", billboardQuad(1.7, 1.7), morphPlasmaSpec(MORPH_PLASMA_ATLAS));
  builder.add(
    effects.flipbook({
      name: "morph-sparks-fb",
      texture: MORPH_SPARKS_ATLAS.texture,
      spriteColumns: MORPH_SPARKS_ATLAS.columns,
      spriteRows: MORPH_SPARKS_ATLAS.rows,
      frameRate: 34,
      loop: false,
      size: 1.55,
      color: "#ffe474",
      blend: "additive"
    }).position(0, -50, -60).runtime({ id: "morph-sparks-fb" })
  );
  builder.add(
    effects.flipbook({
      name: "morph-ripple-fb",
      texture: MORPH_RIPPLE_ATLAS.texture,
      spriteColumns: MORPH_RIPPLE_ATLAS.columns,
      spriteRows: MORPH_RIPPLE_ATLAS.rows,
      frameRate: 30,
      loop: false,
      size: 1.85,
      color: "#7aefff",
      blend: "additive"
    }).position(0, -50, -60).runtime({ id: "morph-ripple-fb" })
  );

  builder.add(
    effects.auroraRibbon({
      name: "morph-ribbon",
      width: 2.5,
      height: 1.05,
      segments: 48,
      color: "#4be8ff",
      colorTop: "#ff9ce3",
      intensity: 1.25,
      sway: 1.15,
      shimmer: 0.85
    }).position(0, -50, -60).runtime({ id: "morph-ribbon" })
  );

  const particles = new Batch(confettiMesh(), POOL.particles + TRAIL_MAX, [1, 1, 1], CORRIDOR_BOUNDS);
  addBatch("particles", particles, toyToonSpec([1, 1, 1], { tone: true, rim: 0.16, clearcoat: 0.45, fogStart: GAME_FOG_START }));

  const breaksTier = detectSplashTier(false);
  builder.add(breaksNode(breaksTier));

  const puff = mergeMeshes([sphereMesh(2.2, 12, 8), sphereMesh(1.5, 12, 8, -1.8, -0.4, 0), sphereMesh(1.3, 12, 8, 1.7, -0.6, 0.4)]);
  const clouds = new Batch(puff, CLOUD_MAX, null, CORRIDOR_BOUNDS);
  addBatch("clouds", clouds, toyToonSpec(hexToLinear(LOOK.cloud), { rim: 0.35, clearcoat: 0.18 }));

  /* Toybox Skyway scenery: pre-merged cloud sea & parallax islands (1 draw each, castShadow: false), viaducts, castle islands & towers. */
  builder.add(
    geometry.custom(mergedCloudSeaGeometry(), {
      name: "sea-0",
      material: material.custom(toyToonSpec([1, 1, 1], { tone: true, rim: 0.25, clearcoat: 0.12 })),
      castShadow: false,
      receiveShadow: false
    })
  );
  for (let i = 0; i < PILLAR_COUNT; i++) {
    builder.add(
      group(`pillar-${i}`, [
        model(MESHY_ASSETS.sssGatePillar, {
          name: `pillar-${i}-l`,
          targetHeight: 7.2,
          role: "setDressing",
          castShadow: false,
          receiveShadow: true
        }).position(-4.4, -0.6, 0),
        model(MESHY_ASSETS.sssGatePillar, {
          name: `pillar-${i}-r`,
          targetHeight: 7.2,
          role: "setDressing",
          castShadow: false,
          receiveShadow: true
        }).position(4.4, -0.6, 0)
      ]).runtime({ id: `pillar-${i}` })
    );
  }
  builder.add(
    geometry.custom(mergedParallaxLayersGeometry(), {
      name: "isles-0",
      material: material.custom(driftSpec(0.2)),
      castShadow: false,
      receiveShadow: false
    })
  );
  BACKDROP_PIECES.forEach((p, idx) => {
    const pose = backdropPose(p, 0, false);
    const landmark = idx % 2 === 0
      ? group(p.id, [
          model(MESHY_ASSETS.sssIslandCandyB, {
            name: `${p.id}-meshy`,
            targetMaxDimension: Math.max(8, p.size * 1.15),
            role: "setDressing",
            castShadow: false,
            receiveShadow: true
          }).position(0, -p.size * 0.35, 0)
        ]).runtime({ id: p.id })
      : idolLandmarkNode(p.id, p.kind, p.size, idx);
    builder.add(
      landmark
        .position(pose.x, pose.y, pose.z)
        .rotation(0, pose.yaw, 0)
        .scale(pose.scale)
    );
  });
  builder.add(buildHorizonStadiumPylonsNode());
  builder.add(buildFloatingPrismClustersNode());

  /* Post-processing stack: crisp studio skyway pipeline (zero depthOfField / motionBlur / redundant SSR pass), ?post=lite|bloom|off supported. */
  const post = options.post ?? "full";
  if (post === "full") {
    builder
      // 6.0 uplift: production-strength contact shadow and GTAO (were 0.58 / 0.42) so the runner, walls, pickups and
      // floating islands sit in the scene; bloom low enough that the tokens, rims and morph bursts glow; a filmic grade
      // per Toybox World (patched on each milestone, see syncMilestoneWorld) and a plum vignette that frames the track.
      // 6.0 pass 2: AO 1 -> 2.2 (6.0 takes intensity above 1 as an exponent on visibility, so the pillar bases, wall
      // feet, island undersides and the runner's contact darken hard while the open deck stays bright), longer contact
      // rays, bloom over the cream deck (0.86 bloomed the sunlit deck and sky into a soft veil) and a richer grade.
      .add(effects.contactShadows({ length: 0.7, thickness: 0.06, steps: 16, intensity: 1, lights: "sun" }))
      .add(effects.ambientOcclusion({ name: "toybox ao", intensity: 2.2, radius: 1.2, falloff: 0.75 }))
      .add(effects.cinematicBloom({ name: "bloom", threshold: 1.24, intensity: 0.32, radius: 0.42 }))
      .add(effects.colorGrade({ name: "grade", contrast: 1.12, saturation: 1.24, ...TOYBOX_WORLDS[0]!.grade, lift: [-0.008, -0.008, -0.002], gain: [0.96, 0.95, 0.94] }))
      .add(effects.vignette({ name: "vignette", intensity: 0.34, smoothness: 2, color: "#2d2346" }));
  } else if (post === "bloom") {
    builder.add(effects.cinematicBloom({ name: "bloom", threshold: 1.22, intensity: 0.22, radius: 0.36 }));
  } else if (post === "lite") {
    builder
      .add(effects.contactShadows({ length: 0.22, thickness: 0.05, steps: 12, intensity: 0.52, lights: "sun" }))
      .add(effects.colorGrade({ name: "grade", contrast: 1.08, saturation: 1.12 }))
      .add(effects.vignette({ name: "vignette", intensity: 0.18, color: "#2d2346" }));
  }

  return {
    scene: builder,
    bind(app: AuraApp): WorldRuntime {
      const handles = new Map<string, NodeHandle>();
      const node = (id: string): NodeHandle => {
        let h = handles.get(id);
        if (!h) handles.set(id, (h = app.nodes.require(id)));
        return h;
      };
      const maybeController = app.camera;
      if (!maybeController) throw new Error("shape-shift-sprint: the app exposes no camera controller");
      const controller: NonNullable<typeof maybeController> = maybeController;

      const segSlots = new Slots<Segment>(POOL.segments);
      const rowSlots = new Slots<WallRow>(POOL.rows);
      const tokenSlots = new Slots<Token>(POOL.tokens);
      const rimKey: number[] = Array.from({ length: POOL.rows * 3 }, () => -1);
      /** Wall cells knocked out by a hit (a non-fit row breaks where the runner struck it instead of ghosting through). */
      const smashed: boolean[] = Array.from({ length: POOL.rows * 3 }, () => false);
      let calm = false;
      const breaks = new WallBreaks(breaksTier, () => app.nodes.get?.(BREAKS_NODE), () => calm);
      /** Wall cells whose row has been resolved: each is offered to the break effect once. */
      const offered: boolean[] = Array.from({ length: POOL.rows * 3 }, () => false);
      const tokenKey: string[] = Array.from({ length: POOL.tokens }, () => "");
      const particleShown: boolean[] = Array.from({ length: POOL.particles + TRAIL_MAX }, () => false);
      const particleColor: string[] = Array.from({ length: POOL.particles + TRAIL_MAX }, () => "");
      let cloudsPlaced = false;
      let lastElapsed = -1;
      let lastDistance = -1;
      let lastShapeIndex = -1;
      let prevPlayerX = 0;
      let steerBank = 0;
      let sphereSpinZ = 0;
      let morphPopTimer = 0;
      let morphDissolveTimer = 0;
      let plasmaTimer = 0;
      let sssShockActive = false;
      let lastResolvedMatchedCount = 0;
      let lastSprintBannerText = sprintGpuBanner.layout.content;
      const SHAPE_BANNER_NAMES = ["SPHERE", "CUBE", "CONE"] as const;
      const triggerGateShockwave = (ox: number, oy: number, oz: number, tintRgb: Rgb): void => {
        gateShockwave.trigger([ox, oy, oz]);
        sssShockActive = true;
        const h = app.nodes.get("sss-gate-shockwave");
        const sw = gateShockwave.shockwave;
        h?.setPosition(ox, oy, oz);
        h?.setUniform?.("u_shockTint", [tintRgb[0] * 0.22, tintRgb[1] * 0.22, tintRgb[2] * 0.22]);
        h?.setUniform?.("u_shockOrigin", [ox, oy, oz]);
        h?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
        gateForceField.hit([ox, oy, oz], 1.4);
      };
      let plasmaTint: Rgb = SHAPE_LINEAR[0] as Rgb;
      let worldCursor = 0;
      let lastUploadedWorld = -999;

      // Presentation-only confetti trail: its own counted stream, never the gameplay RNG.
      const trailRng = new GameRng(0x511a7);
      const trail: TrailChip[] = Array.from({ length: TRAIL_MAX }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, color: 0 }));
      let trailAcc = 0;
      let trailCursor = 0;

      let gradeLive = (options.post ?? "full") === "full";
      const worldLitNodes = ["road", "road-skirt", "walls", "rims", "tokens", "particles", "clouds"] as const;
      function syncMilestoneWorld(targetMilestone: number, dt: number, snap: boolean): void {
        if (snap) worldCursor = targetMilestone;
        else worldCursor += (targetMilestone - worldCursor) * Math.min(1, dt * 1.6);
        if (Math.abs(worldCursor - lastUploadedWorld) < 0.003) return;
        lastUploadedWorld = worldCursor;
        const w = sampleToyboxWorld(worldCursor);
        const sky = node("sky");
        sky.setUniform?.("zenithColor", [...w.zenith]);
        sky.setUniform?.("midColor", [...w.mid]);
        sky.setUniform?.("lowColor", [...w.low]);
        sky.setUniform?.("fogColor", [...w.fog]);
        sky.setUniform?.("fogLow", [...w.fogLow]);
        sky.setUniform?.("sunTint", [...w.sunTint]);
        for (const id of worldLitNodes) {
          const h = node(id);
          h.setUniform?.("fogColor", [...w.fog]);
          h.setUniform?.("fogLow", [...w.fogLow]);
          h.setUniform?.("sunTint", [...w.sunTint]);
        }
        if (gradeLive) {
          try { app.post?.setEffect("colorGrade", { temperature: w.grade.temperature, tint: w.grade.tint, vibrance: w.grade.vibrance }); } catch { gradeLive = false; }
        }
      }

      function placeClouds(): void {
        const spots: readonly (readonly [number, number, number, number])[] = [
          [-16, 14, -60, 1.4], [18, 17, -80, 1.8], [-26, 19, -110, 2.2], [12, 13, -45, 1.1],
          [30, 21, -125, 2.4], [-10, 16, -95, 1.6], [24, 12, -55, 1.0], [-32, 15, -75, 1.5]
        ];
        spots.forEach(([x, y, z, s], i) => clouds.place(i, x, y, z, 0, s, s * 0.7, s));
        clouds.flush(node("clouds"));
        cloudsPlaced = true;
      }

      let calmPortrait = false;
      function updateScenery(scrollNow: number, elapsedNow: number, reducedNow: boolean): void {
        const pillarSpan = PILLAR_SPACING * PILLAR_COUNT;
        for (let i = 0; i < PILLAR_COUNT; i++) {
          const z = ((((i * PILLAR_SPACING + scrollNow) % pillarSpan) + pillarSpan) % pillarSpan) - pillarSpan + 30;
          const visible = i % PILLAR_STEP === 0 && z > -128 && z < 16;
          const h = node(`pillar-${i}`).setVisible(visible);
          if (visible) h.setPosition(0, 0, z);
        }
        for (const [i, piece] of BACKDROP_PIECES.entries()) {
          const pose = backdropPose(piece, elapsedNow, reducedNow);
          // The candy islands (every other piece, all on the left) are dark red models: beside the walls of a portrait frame they flashed.
          const visible = !(calmPortrait && i % 2 === 0) && pose.scale > 0.04 && pose.z > -205 && pose.z < 26;
          const h = node(piece.id).setVisible(visible);
          if (visible) h.setPosition(pose.x, pose.y, pose.z).setRotation(0, pose.yaw, 0).setScale(pose.scale);
        }
      }

      function writeParticle(i: number, x: number, y: number, z: number, yaw: number, scale: number, color: string, rgb: Rgb): void {
        particles.place(i, x, y, z, yaw, scale, scale, scale);
        if (particleColor[i] !== color) {
          particles.setTone(i, rgb);
          particleColor[i] = color;
        }
        particleShown[i] = true;
      }

      /** `PORTRAIT_CALM.wall` on a phone held upright, uploaded only when the frame turns. The islands' shader sees the shape itself. */
      function calmWalls(portrait: boolean): void {
        if (portrait === calmPortrait) return;
        calmPortrait = portrait;
        const wall = portrait ? PORTRAIT_CALM.wall : 1;
        node("walls").setUniform?.("baseColor", [WALL_LINEAR[0] * wall, WALL_LINEAR[1] * wall, WALL_LINEAR[2] * wall]);
      }

      let runwayPylons = true;
      /** The ice pylons stand in a portrait frame only: in a wide one they flashed beside the islands at every change of lane (WCAG 2.3.1). */
      function showRunwayPylons(portrait: boolean): void {
        if (portrait === runwayPylons) return;
        runwayPylons = portrait;
        for (let i = 0; i < 4; i++) node(`sss-ice-runway-${i}`).setVisible(portrait);
      }

      function update(simNow: ShapeShiftSim, aspect: number, view: WorldView = {}): void {
        calmWalls(aspect < 1);
        showRunwayPylons(aspect < 1);
        const o = simNow.o;
        const elapsed = simNow.elapsed;
        const scroll = simNow.scroll;
        const p = simNow.player;
        const reduced = view.reducedMotion === true;
        const dt = lastElapsed < 0 ? 0 : Math.min(0.1, Math.max(0, elapsed - lastElapsed));
        const restarted = lastDistance < 0 || o.distance < lastDistance - 1;
        if (restarted) {
          for (const chip of trail) chip.life = 0;
          prevPlayerX = p.x;
          steerBank = 0;
          sphereSpinZ = 0;
          morphPopTimer = 0;
          morphDissolveTimer = 0;
          plasmaTimer = 0;
          lastShapeIndex = o.shapeIndex;
          lastResolvedMatchedCount = 0;
          gateShockwave.update(1.0);
          sssShockActive = false;
          gateForceField.effect.clearHits();
        }
        lastElapsed = elapsed;
        lastDistance = o.distance;

        syncMilestoneWorld(o.milestone, dt, restarted || reduced);

        /* Trigger snappy morph/perfect plasma burst + elastic pop + material.dissolve edge-burn shell */
        if (o.phase === "playing" && o.shapeIndex !== lastShapeIndex && lastShapeIndex >= 0) {
          morphPopTimer = 0.34;
          morphDissolveTimer = 0.48;
          plasmaTimer = 0.42;
          plasmaTint = SHAPE_LINEAR[o.shapeIndex] as Rgb;
        }
        lastShapeIndex = o.shapeIndex;
        if (view.burstTrigger === "morph" || view.burstTrigger === "perfect") {
          plasmaTint = view.burstTrigger === "perfect" ? hexToLinear("#ffe066") : (SHAPE_LINEAR[o.shapeIndex] as Rgb);
          // A perfect gate comes up to 2.2 times a second: it gets the small ring and the breaking wall, not the burst.
          if (view.burstTrigger === "morph") {
            plasmaTimer = 0.42;
            morphPopTimer = 0.34;
            morphDissolveTimer = 0.48;
          }
          if (!reduced && view.burstTrigger === "perfect") {
            triggerGateShockwave(p.x, 0.25, p.z, plasmaTint);
          }
        }

        /* road (scrolling frame) */
        segSlots.retain(simNow.segments, (slot) => road.collapse(slot));
        for (const seg of simNow.segments) {
          const { slot, fresh } = segSlots.use(seg);
          if (slot >= 0 && fresh) road.place(slot, 0, 0, scrollFrameZ(seg.z, scroll), 0, 1, 1, 1);
        }
        node("road").setPosition(0, 0, scroll);
        node("road-skirt").setPosition(0, 0, ((scroll % SKIRT_DIMS.period) + SKIRT_DIMS.period) % SKIRT_DIMS.period);
        road.flush(node("road"), false);

        /* molded 3D cutout wall cells + 3D bevelled shape collars + sculpted gate portals (scrolling frame) */
        let nearestGateDist = 99;
        let nearestRow: WallRow | null = null;
        const activePortalSlots = new Set<number>();
        rowSlots.retain(simNow.rows, (slot) => {
          node(`gate-portal-${slot}`).setVisible(false);
          for (let i = 0; i < 3; i++) {
            walls.collapse(slot * 3 + i);
            contact.collapse(slot * 3 + i);
            rims.collapse(slot * 3 + i);
            rimKey[slot * 3 + i] = -1;
            smashed[slot * 3 + i] = false;
          }
        });
        for (const row of simNow.rows) {
          const dGate = Math.abs(row.z - p.z);
          if (dGate < nearestGateDist) {
            nearestGateDist = dGate;
            nearestRow = row;
          }
          const { slot, fresh } = rowSlots.use(row);
          if (slot < 0) continue;
          const portalVisible = row.z > -72 && row.z - p.z < PORTAL_FOLD.gone;
          if (portalVisible) {
            activePortalSlots.add(slot);
            node(`gate-portal-${slot}`).setVisible(true).setPosition(0, 0, row.z).setScale([1, portalHeight(row.z - p.z), 1]);
          } else {
            node(`gate-portal-${slot}`).setVisible(false);
          }
          const z = scrollFrameZ(row.z, scroll);
          row.holes.forEach((hole, i) => {
            const idx = slot * 3 + i;
            if (fresh) { smashed[idx] = false; offered[idx] = false; }
            if (smashed[idx]) return;
            const struck = row.resolved && row.matchedLane < 0 && nearestLaneIndex(row, p.x) === i;
            // Offered once, when the row is resolved; a passed cell that throws nothing fades out with the rest of its wall.
            const broke = row.resolved && !offered[idx] && (struck || row.matchedLane === i) && !reduced && breaks.cell(hole.laneX, row.z, hole.shapeIndex, o.speed) > 0;
            offered[idx] = row.resolved;
            if (broke || struck) {
              // Fitted through, or hit (mismatch, or the runner's centre was on solid wall): the cell breaks out of the row.
              smashed[idx] = true;
              walls.collapse(idx);
              contact.collapse(idx);
              rims.collapse(idx);
              rimKey[idx] = -1;
              return;
            }
            if (row.z - p.z > WALL_FADE.gone) {
              smashed[idx] = true;
              walls.collapse(idx);
              contact.collapse(idx);
              rims.collapse(idx);
              rimKey[idx] = -1;
              return;
            }
            // The wall itself fades out where it stands (dichroicGateSpec); its rims sink into the road.
            const sinkY = wallRetractY(row.z - p.z);
            if (fresh) walls.place(idx, hole.laneX, 0, z, 0, 1, 1, 1, wallMeshes[hole.shapeIndex]);
            if (fresh || sinkY < 0) {
              contact.place(idx, hole.laneX, 0.025 + sinkY, z + WALL_DIMS.thickness / 2, 0, 1, 1, 1);
              rims.place(idx, hole.laneX, WALL_DIMS.openingCenterY + sinkY, z + WALL_DIMS.thickness / 2 + 0.005, 0, 1, 1, 1, rimMeshes[hole.shapeIndex]);
            }
            const fits = hole.shapeIndex === o.shapeIndex || o.wildcardTimer > 0;
            const matched = row.resolved && row.matchedLane === i;
            // Highlight matching cutout edges brightly once within 18 m ahead of the runner.
            const within18m = !row.resolved && row.z <= p.z + 1 && row.z >= p.z - 18;
            const proximityBoost = fits && within18m ? 0.42 * (1 - Math.max(0, p.z - row.z) / 18) : 0;
            const pulse = fits && !reduced ? 0.14 * (0.5 + 0.5 * Math.sin(elapsed * 7.5)) : 0;
            const glow = matched ? LOOK.rimGlowMatched : fits ? LOOK.rimGlow + proximityBoost + pulse : 0;
            const near = rimNear(row.z - p.z), passing = rimPassing(row.z - p.z);
            const own = hole.shapeIndex === o.shapeIndex;
            const key = (hole.shapeIndex * 200 + Math.round(glow * 50)) * 40 + (near + passing) * 16 + (own ? 0.5 : 0);
            if (rimKey[idx] !== key) {
              const shape = hole.shapeIndex, close = mixRgb((own ? RIM_OWN : RIM_NEAR)[shape]!, (own ? RIM_OWN_PASS : RIM_NEAR_PASS)[shape]!, passing);
              rims.setTone(idx, mixRgb(scaled(SHAPE_LINEAR[shape] as Rgb, 1 + glow), close, near));
              rimKey[idx] = key;
            }
          });
        }
        for (let slot = 0; slot < POOL.rows; slot++) {
          if (!activePortalSlots.has(slot)) node(`gate-portal-${slot}`).setVisible(false);
        }
        node("walls").setPosition(0, 0, scroll);
        node("wall-contact").setPosition(0, 0, scroll);
        node("rims").setPosition(0, 0, scroll);
        walls.flush(node("walls"));
        contact.flush(node("wall-contact"), false);
        rims.flush(node("rims"));
        calm = reduced;
        breaks.pieces.step(dt, scroll);

        // Aura3D 6.4.2 glowing gate force-field accent on the nearest approaching gate + clean-pass shockwave.
        const resolvedMatched = simNow.rows.filter((r) => r.resolved && r.matchedLane >= 0).length;
        if (!reduced && o.phase === "playing" && resolvedMatched > lastResolvedMatchedCount) {
          triggerGateShockwave(p.x, 0.24, p.z, SHAPE_LINEAR[o.shapeIndex] as Rgb);
        }
        lastResolvedMatchedCount = resolvedMatched;
        const gateFieldNode = app.nodes.get("sss-gate-field-accent");
        const iceLeftNode = app.nodes.get("sss-gate-ice-pylon-l");
        const iceRightNode = app.nodes.get("sss-gate-ice-pylon-r");
        const approachingGate = Boolean(nearestRow && !nearestRow.resolved && nearestRow.z > -44 && nearestRow.z < p.z + 0.5 && o.phase === "playing");
        if (iceLeftNode && iceRightNode) {
          iceLeftNode.setVisible(approachingGate && calmPortrait);
          iceRightNode.setVisible(approachingGate && calmPortrait);
          if (approachingGate && nearestRow) {
            const tall = portalHeight(nearestRow.z - p.z);
            iceLeftNode.setScale([1, tall, 1]);
            iceRightNode.setScale([1, tall, 1]);
            iceLeftNode.setPosition(-4.75, 1.75 * tall, nearestRow.z + 0.1).setRotation(0, reduced ? 0 : elapsed * 0.9, 0);
            iceRightNode.setPosition(4.75, 1.75 * tall, nearestRow.z + 0.1).setRotation(0, reduced ? 0 : -elapsed * 0.9, 0);
          }
        }
        if (gateFieldNode) {
          const approaching = approachingGate;
          gateFieldNode.setVisible(approaching);
          if (approaching && nearestRow) {
            gateFieldNode.setPosition(0, 1.55, nearestRow.z + 0.08);
            gateForceField.update(Math.max(0, Math.min(0.1, dt)));
            const ffU = gateForceField.effect.getUniforms();
            const shapeRgb = SHAPE_LINEAR[o.shapeIndex] as Rgb;
            gateFieldNode.setUniform?.("u_ffColor", [shapeRgb[0], shapeRgb[1], shapeRgb[2]]);
            gateFieldNode.setUniform?.("u_ffParams1", [...(ffU.u_ffParams1!.value as readonly number[])]);
            for (let hi = 0; hi < 4; hi += 1) {
              const ho = ffU[`u_hitOrigin${hi}`];
              const hp = ffU[`u_hitParam${hi}`];
              if (ho) gateFieldNode.setUniform?.(`u_hitOrigin${hi}`, [...(ho.value as readonly number[])]);
              if (hp) gateFieldNode.setUniform?.(`u_hitParam${hi}`, [...(hp.value as readonly number[])]);
            }
          }
        }
        if (sssShockActive) {
          const progress = gateShockwave.update(Math.max(0, Math.min(0.1, dt)));
          const sw = gateShockwave.shockwave;
          const h = app.nodes.get("sss-gate-shockwave");
          h?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
          h?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
          if (progress >= 1) sssShockActive = false;
        }

        /* sculpted 3D pickup medallions + rotating holographic next-shape mini-preview inside morph rings */
        let nearestMorph: Token | null = null;
        tokenSlots.retain(simNow.tokens, (slot) => { tokens.collapse(slot); tokenKey[slot] = ""; });
        for (const t of simNow.tokens) {
          const { slot, fresh } = tokenSlots.use(t);
          if (slot < 0) continue;
          if (t.type === "morph" && !t.taken && t.z <= p.z + 1 && (!nearestMorph || t.z > nearestMorph.z)) {
            nearestMorph = t;
          }
          const variant = TOKEN_VARIANT_INDEX[t.type];
          const bob = reduced ? 0 : Math.sin(elapsed * 4.2 + t.z * 0.25) * 0.09;
          const yaw = reduced ? 0 : elapsed * 2.4 + t.z * 0.15;
          if (fresh || (!reduced && dt > 0)) {
            tokens.place(slot, t.laneX, t.baseY + bob, scrollFrameZ(t.z, scroll), yaw, 1, 1, 1, tokenMeshes[variant]);
          }
          const morphIndex = (o.shapeIndex + 1 + (Math.floor(elapsed * 1.4) % 2)) % 3;
          const key = t.type === "morph" ? `morph${morphIndex}` : t.type;
          if (tokenKey[slot] !== key) {
            tokens.setTone(slot, t.type === "morph" ? (SHAPE_LINEAR[morphIndex] as Rgb) : TOKEN_LINEAR[t.type]);
            tokenKey[slot] = key;
          }
        }
        const nextPreviewShape = (o.shapeIndex + 1) % 3;
        for (const sIdx of [0, 1, 2] as const) {
          const ph = node(`morph-preview-${sIdx}`);
          const showPreview = nearestMorph !== null && sIdx === nextPreviewShape && o.phase === "playing";
          ph.setVisible(showPreview);
          if (showPreview && nearestMorph) {
            const bob = reduced ? 0 : Math.sin(elapsed * 4.2 + nearestMorph.z * 0.25) * 0.09;
            ph.setPosition(nearestMorph.laneX, nearestMorph.baseY + bob + 0.36, nearestMorph.z);
            ph.setRotation(reduced ? 0 : elapsed * 1.4, reduced ? 0 : elapsed * 2.8, 0);
            ph.setScale(0.92 + (reduced ? 0 : 0.08 * Math.sin(elapsed * 6)));
          }
        }
        node("tokens").setPosition(0, 0, scroll);
        tokens.flush(node("tokens"));

        /* player forms: cube corner-lift physics, sphere steer roll, cone glider hop+bank, gate squeeze & morph pop */
        if (dt > 0) {
          const vx = Math.max(-18, Math.min(18, (p.x - prevPlayerX) / dt));
          prevPlayerX = p.x;
          steerBank += (vx * 0.038 - steerBank) * Math.min(1, dt * 14);
          steerBank = Math.max(-0.32, Math.min(0.32, steerBank));
          sphereSpinZ = (sphereSpinZ - vx * dt * 1.4) % (Math.PI * 2);
          if (morphPopTimer > 0) morphPopTimer = Math.max(0, morphPopTimer - dt);
          if (morphDissolveTimer > 0) morphDissolveTimer = Math.max(0, morphDissolveTimer - dt);
          if (plasmaTimer > 0) plasmaTimer = Math.max(0, plasmaTimer - dt);
        }

        const baseY = PLAYER_BASE_Y[o.shapeIndex] as number;
        const gateWave = !reduced && nearestGateDist < 0.95 ? Math.cos((nearestGateDist / 0.95) * (Math.PI / 2)) : 0;
        const popWave = !reduced && morphPopTimer > 0 ? Math.sin((morphPopTimer / 0.34) * Math.PI * 1.5) * (morphPopTimer / 0.34) * 0.22 : 0;
        const syFactor = Math.max(0.75, 1 + 0.12 * gateWave + popWave);
        const sxzFactor = 1 / Math.sqrt(syFactor);

        const runnerStrideBob = o.shapeIndex === 0 && !reduced && o.phase === "playing"
          ? 0.042 * p.scale * Math.abs(Math.sin(elapsed * 13.5))
          : 0;
        const coupeSuspensionBob = o.shapeIndex === 1 && !reduced && o.phase === "playing"
          ? 0.012 * p.scale * Math.sin(elapsed * 16)
          : 0;
        const gliderHoverBob = o.shapeIndex === 2 && !reduced && o.phase === "playing"
          ? 0.052 * p.scale * (0.5 + 0.5 * Math.sin(elapsed * 7.2))
          : 0;
        const runY = baseY * p.scale * syFactor + runnerStrideBob + coupeSuspensionBob + gliderHoverBob;
        // Gate dive: only when this row is (or, unresolved, would be) a fit, so a hit still strikes the wall low.
        const dive = gateDive(o.shapeIndex, p.scale, nearestGateDist);
        const diveW = nearestRow && rowFits(nearestRow, simNow) ? dive.weight : 0;
        const playerCenterY = runY + (dive.centerY - runY) * diveW;
        const bodySx = p.scale * sxzFactor + (dive.scale - p.scale * sxzFactor) * diveW;
        const bodySy = p.scale * syFactor + (dive.scale - p.scale * syFactor) * diveW;
        const gap = [p.x, playerCenterY, p.z, RUNNER_GAP.radius * Math.max(p.scale, bodySx, bodySy)];
        node("walls").setUniform?.("runner", gap);
        node("rims").setUniform?.("runner", gap);

        for (let i = 0; i < 3; i++) {
          const h = node(`player-${i}`);
          const on = i === o.shapeIndex && p.visible && o.phase !== "splash";
          h.setVisible(on);
          if (on) {
            h.setPosition(p.x, playerCenterY, p.z)
              .setScale([bodySx, bodySy, bodySx]);
            if (i === 0) {
              const pitch = reduced ? 0 : -0.1 + 0.035 * Math.sin(elapsed * 13.5);
              h.setRotation(pitch, reduced ? 0 : -steerBank * 0.55, reduced ? 0 : -steerBank * 0.65);
            } else if (i === 1) {
              const pitch = reduced ? 0 : 0.015 * Math.sin(elapsed * 14);
              h.setRotation(pitch, reduced ? 0 : -steerBank * 0.68, reduced ? 0 : steerBank * 0.24);
            } else {
              const pitch = reduced ? 0 : 0.055 + 0.035 * Math.sin(elapsed * 5.8);
              h.setRotation(pitch, reduced ? 0 : -steerBank * 0.62, reduced ? 0 : -steerBank * 1.2);
            }
          }
        }

        // Mascot feet: alternate stride while running (lift + swing), planted otherwise.
        {
          const stride = mascotStride(elapsed, o.phase === "playing" && p.visible, reduced);
          for (let f = 0; f < 2; f++) {
            const k = f === 0 ? stride : -stride;
            node(`player-${o.shapeIndex}-foot-${f}`)
              .setPosition(f === 0 ? -MORPH_FOOT.dx : MORPH_FOOT.dx, MORPH_FOOT_BASE_Y[o.shapeIndex]! + Math.max(0, k) * 0.09, -k * 0.16)
              .setRotation(k * 0.5, 0, 0);
          }
        }

        /* Flank rival morph pacers (`rival-0` Spiral Auger Drill-Boat, `rival-1` Plum Aero-Coupe) */
        const rivalsOn = o.phase === "playing";
        for (const rIdx of [0, 1] as const) {
          const rh = node(`rival-${rIdx}`).setVisible(rivalsOn);
          if (rivalsOn) {
            const side = rIdx === 0 ? -1 : 1;
            const rz = -11.5 - rIdx * 6.5 + (reduced ? 0 : Math.sin(elapsed * (0.95 + rIdx * 0.28) + rIdx * 2.1) * 7.5);
            const rx = side * 5.18 + (reduced ? 0 : Math.sin(elapsed * 1.8 + rIdx * 1.7) * 0.16);
            const ry = (rIdx === 0 ? 0.52 : 0.44) + (reduced ? 0 : Math.sin(elapsed * 5.4 + rIdx * 1.3) * 0.08);
            const rBank = reduced ? 0 : Math.cos(elapsed * 1.8 + rIdx * 1.7) * -0.14 * side;
            rh.setPosition(rx, ry, rz).setRotation(0.02, 0, rBank).setScale(0.96);
            const spin = idolRivalSpin(elapsed, reduced);
            if (rIdx === 0) node("rival-0-auger").setRotation(0, 0, spin.auger);
            else for (let f = 0; f < IDOL_RIVAL_PARTS.fans.length; f++) node(`rival-1-fan-${f}`).setRotation(0, 0, f === 0 ? spin.fan : -spin.fan);
          }
        }

        const playerShown = p.visible && o.phase !== "splash";
        node("ball-shadow")
          .setVisible(playerShown)
          .setPosition(p.x, 0.035, p.z)
          .setScale(p.scale * 0.9 * sxzFactor);

        const hydroOn = playerShown && o.phase === "playing" && (o.shapeIndex !== 0 || o.multiplier >= 3);
        const hydroNode = node("hydro-glow").setVisible(hydroOn);
        if (hydroOn) {
          const hydroTint = SHAPE_LINEAR[o.shapeIndex] as Rgb;
          hydroNode
            .setPosition(p.x, 0.042, p.z + 0.12)
            .setScale(p.scale * (1.05 + 0.06 * Math.sin(elapsed * 7)));
          hydroNode.setUniform?.("accentColor", [...hydroTint]);
        }

        const shieldOn = o.shieldActive && o.phase === "playing";
        node("shield").setVisible(shieldOn);
        if (shieldOn) {
          node("shield")
            .setPosition(p.x, playerCenterY, p.z)
            .setScale(p.scale * (1.04 + 0.04 * Math.sin(elapsed * 4.5)));
        }

        const ringOn = o.wildcardTimer > 0 && o.phase === "playing";
        node("wildcard-ring").setVisible(ringOn);
        if (ringOn) {
          node("wildcard-ring")
            .setPosition(p.x, 0.065, p.z)
            .setScale(1.04 + 0.08 * Math.sin(elapsed * 6));
        }

        /* 8x4 live-texture flipbook bursts (`sparks` + `ripple`) + plasma + liquid-metal morph shockwave + aurora ribbon */
        const plasmaOn = !reduced && plasmaTimer > 0 && o.phase === "playing";
        const plasmaNode = node("morph-plasma").setVisible(plasmaOn);
        const liquidRingNode = node("morph-liquid-ring").setVisible(plasmaOn);
        const ribbonNode = node("morph-ribbon").setVisible(plasmaOn);
        const sparksFb = node("morph-sparks-fb").setVisible(plasmaOn);
        const rippleFb = node("morph-ripple-fb").setVisible(plasmaOn);
        if (plasmaOn) {
          const progress = Math.min(0.999, Math.max(0, 1 - plasmaTimer / 0.42));
          const burstScale = p.scale * (0.95 + 0.85 * progress);
          plasmaNode
            .setPosition(p.x, playerCenterY + 0.1, p.z + 0.18)
            .setScale(burstScale);
          plasmaNode.setUniform?.("progress", progress);
          plasmaNode.setUniform?.("tintColor", [...plasmaTint]);
          liquidRingNode
            .setPosition(p.x, 0.085, p.z)
            .setScale(p.scale * (0.85 + 1.15 * progress));
          liquidRingNode.setUniform?.("progress", progress);
          liquidRingNode.setUniform?.("tintColor", [...plasmaTint]);
          sparksFb
            .setPosition(p.x, playerCenterY + 0.2, p.z + 0.08)
            .setScale(p.scale * (0.85 + 0.65 * progress));
          rippleFb
            .setPosition(p.x, playerCenterY + 0.08, p.z - 0.08)
            .setScale(p.scale * (0.75 + 0.95 * progress));
          ribbonNode
            .setPosition(p.x, playerCenterY + 0.15, p.z - 0.15)
            .setScale(0.65 + 0.55 * progress);
        }

        /* Aura3D 6.4.2 material.dissolve edge-burn shell driven dynamically by shape-morph progress */
        const dissolveNode = app.nodes.get("sss-morph-dissolve-shell");
        if (dissolveNode) {
          const dissolveOn = !reduced && morphDissolveTimer > 0 && o.phase === "playing";
          dissolveNode.setVisible(dissolveOn);
          if (dissolveOn) {
            const dProg = Math.min(0.99, Math.max(0.01, 1 - morphDissolveTimer / 0.48));
            const shapeCol = SHAPE_LINEAR[o.shapeIndex] as Rgb;
            dissolveNode
              // In a portrait frame it hid the runner: there it opens behind him.
              .setPosition(p.x, playerCenterY, p.z - (calmPortrait ? MORPH_SHELL_BACK * p.scale : 0))
              .setRotation(0, elapsed * 3.2, 0)
              .setScale(p.scale * (1.02 + 0.34 * dProg));
            dissolveNode.setUniform?.("u_disParams0", [dProg, 0, 0.12, 5.2]);
            dissolveNode.setUniform?.("u_disEdgeColor", [shapeCol[0], shapeCol[1], shapeCol[2]]);
          }
        }

        const shapeLabel = SHAPE_BANNER_NAMES[o.shapeIndex] ?? "SPHERE";
        const nextSprintBanner = `${shapeLabel}  ${Math.round(o.speed)} M/S  X${o.multiplier}`;
        if (nextSprintBanner !== lastSprintBannerText) {
          lastSprintBannerText = nextSprintBanner;
          sprintGpuBanner.reshape(nextSprintBanner);
          (node("sss-sprint-banner") as NodeHandle & { setText?(value: string): void }).setText?.(nextSprintBanner);
        }

        /* sim burst particles (world space) */
        simNow.particles.forEach((part, i) => {
          if (part.visible) {
            writeParticle(i, part.x, part.y, part.z, elapsed * 3 + i, part.scale * (0.4 + 0.6 * (part.life / part.max)), part.color, hexToLinear(part.color));
          } else if (particleShown[i]) {
            particles.collapse(i);
            particleShown[i] = false;
          }
        });

        /* shape-confetti trail (presentation only, own RNG stream) */
        if (o.phase === "playing" && !reduced && dt > 0) {
          trailAcc += dt * LOOK.confettiTrailRate;
          while (trailAcc >= 1) {
            trailAcc -= 1;
            const chip = trail[trailCursor % TRAIL_MAX] as (typeof trail)[number];
            trailCursor++;
            chip.life = 0.8;
            chip.x = p.x + (trailRng.next() - 0.5) * 0.5;
            chip.y = 0.25 + trailRng.next() * 0.3;
            chip.z = p.z + 0.5;
            chip.vx = (trailRng.next() - 0.5) * 1.2;
            chip.vy = 1 + trailRng.next() * 1.4;
            chip.vz = o.speed * (0.85 + trailRng.next() * 0.2);
            chip.spin = trailRng.next() * Math.PI * 2;
            chip.color = o.shapeIndex;
          }
        }
        trail.forEach((chip, j) => {
          const i = POOL.particles + j;
          if (chip.life > 0 && dt > 0 && advanceTrailChip(chip, dt)) {
            const color = LOOK.shapes[chip.color] as string;
            writeParticle(i, chip.x, Math.max(0.05, chip.y), chip.z, chip.spin + elapsed * 4, trailChipScale(chip.life), color, SHAPE_LINEAR[chip.color] as Rgb);
          } else if (particleShown[i]) {
            particles.collapse(i);
            particleShown[i] = false;
          }
        });
        particles.flush(node("particles"));

        if (!cloudsPlaced) placeClouds();
        updateScenery(scroll, elapsed, reduced);

        /* camera + real-time ImpactRig trauma & boost FOV kick */
        const pose = view.camera ?? view.shown?.camera ?? { x: 0.5 * p.x, y: p.y + 5, z: p.z + 9, lookX: p.x, lookY: p.y, lookZ: p.z - 10 };
        const shake = reduced ? { x: 0, y: 0 } : shakeOffset(elapsed, o.shakeTimer);
        const rigShake = reduced || !view.impactShake ? [0, 0, 0] as const : view.impactShake;
        const rigRoll = reduced ? 0 : (view.impactRoll ?? 0);
        const rigFov = reduced ? 0 : (view.impactFovDeg ?? 0);
        const baseFov = aspect >= 1 ? 55 : 55 + 25 * Math.min(1, (1 - aspect) / 0.5);
        const fov = Math.max(42, Math.min(92, baseFov + (reduced ? 0 : o.fovPunch * 6) + rigFov));
        const sx = shake.x + rigShake[0];
        const sy = shake.y + rigShake[1];
        controller.setPose({
          position: [pose.x + sx, pose.y + sy, pose.z + rigShake[2]],
          target: [pose.lookX + sx * 0.5, pose.lookY + sy * 0.25, pose.lookZ],
          up: [Math.sin(rigRoll), Math.cos(rigRoll), 0],
          fov
        }, { cut: false });
      }

      const batches = [road, walls, rims, tokens, particles, clouds, contact];
      const warmIds = [
        "shield", "wildcard-ring", "hydro-glow", "morph-liquid-ring", "morph-plasma", "morph-sparks-fb", "morph-ripple-fb",
        "morph-preview-0", "morph-preview-1", "morph-preview-2",
        "sss-morph-dissolve-shell", "sss-gate-ice-pylon-l", "sss-gate-ice-pylon-r",
        "morph-ribbon", "rival-0", "rival-1", ...PLAYER_IDS,
        ...Array.from({ length: POOL.rows }, (_, slot) => `gate-portal-${slot}`),
        ...Array.from({ length: PILLAR_COUNT }, (_, slot) => `pillar-${slot}`),
        ...BACKDROP_PIECES.map(piece => piece.id)
      ];
      // As the island layer drifts out of view, just one copy of a repeated GLB
      // can remain. Exercise that draw at full size as well as the grouped pass.
      function warmSingleLandmarks(): void {
        const seen = new Set<string>();
        for (const [i, piece] of BACKDROP_PIECES.entries()) {
          const modelId = (i % 2 === 0 ? MESHY_ASSETS.sssIslandCandyB : idolLandmarkAsset(piece.kind, i)).url;
          const first = !seen.has(modelId);
          const h = node(piece.id).setVisible(first);
          if (!first) continue;
          h.setScale(1).setPosition((seen.size - 1) * 8, -piece.size * 0.25, -26);
          seen.add(modelId);
        }
        for (let i = 1; i < PILLAR_COUNT; i++) node(`pillar-${i}`).setVisible(false);
        for (let i = 1; i < POOL.rows; i++) node(`gate-portal-${i}`).setVisible(false);
        for (const id of PLAYER_IDS) node(id).setVisible(id === "player-0");
        node("player-0").setPosition(0, PLAYER_BASE_Y[0], 0);
        node("shield").setPosition(0, PLAYER_BASE_Y[0], 0);
        node("wildcard-ring").setPosition(0, 0.065, 0);
      }

      function warm(on: boolean): void {
        // Exercise both the camera and the shadow pass. The old parking spot
        // was outside the sun's fitted corridor, so the first gate compiled in play.
        const parkY = 0, parkZ = -14;
        breaks.pieces.warm(on);
        for (const id of warmIds) {
          const h = node(id).setVisible(on);
          if (on) h.setPosition(0, parkY, parkZ);
        }
        if (on) {
          for (const piece of BACKDROP_PIECES) node(piece.id).setScale(0.1);
          road.place(0, 0, parkY, parkZ, 0, 1, 1, 1);
          walls.place(0, 0, parkY, parkZ, 0, 1, 1, 1);
          rims.place(0, 2, parkY, parkZ, 0, 1, 1, 1);
          tokens.place(0, 4, parkY, parkZ, 0, 1, 1, 1);
          particles.place(0, 6, parkY, parkZ, 0, 0.2, 0.2, 0.2);
          clouds.place(0, 8, parkY, parkZ, 0, 1, 1, 1);
          contact.place(0, 12, parkY, parkZ, 0, 1, 1, 1);
          for (const b of batches) b.flush(node(BATCH_IDS[batches.indexOf(b)] as string));
        } else {
          road.collapse(0); walls.collapse(0); rims.collapse(0); tokens.collapse(0); particles.collapse(0); clouds.collapse(0);
          contact.collapse(0);
          for (const b of batches) b.flush(node(BATCH_IDS[batches.indexOf(b)] as string));
          cloudsPlaced = false;
        }
      }

      return {
        update,
        warm,
        warmSingleLandmarks,
        get nodeCount() { return handles.size; },
        get uploadedVertices() { return batches.reduce((sum, b) => sum + b.uploadedVertices, 0); }
      };
    }
  };
}
