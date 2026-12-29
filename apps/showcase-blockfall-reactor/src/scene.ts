// Blockfall Reactor scene: a procedural reactor cabinet assembled from
// multi-part, multi-material Aura3D primitives around the 10x20 well (PRD
// §6.1, §7.8: abstract arcade sets stay procedural, never one-material
// stand-ins). The generated idol GLBs this replaced drew as shattered shards
// (PRD A.7 item 2), so none are mounted. Side-effect free, so the
// art-direction test can audit the authored scene without mounting the game.
import {
  camera,
  effects,
  game,
  geometry,
  group,
  instances,
  lights,
  lod,
  looks,
  material,
  prefabs,
  primitives,
  scene,
  text,
  text3D,
  type AuraColor,
  type AuraMaterialSpec,
  type AuraNodeInput,
  type AuraTransformSpec,
  type AuraVec3
} from "@aura3d/engine";
import { BOARD_HEIGHT, BOARD_WIDTH, HIDDEN_ROWS, VISIBLE_ROWS, type Board, type Piece } from "./sim";
import { allReactorShaderSpecs, burnDissolveSpec, nixieTubeSpec, plasmaShockwaveSpec, temperedMetalSpec } from "./reactor-shaders";
export { allReactorShaderSpecs };

export const LOOK_ID = "neon-arcade" as const;
export const cellSize = 0.24;
export const boardOrigin = { x: -1.2, y: -2.18 };
export const boardTop = boardOrigin.y + VISIBLE_ROWS * cellSize;
export const boardCenterY = (boardOrigin.y + boardTop) / 2;
export const wellWidth = BOARD_WIDTH * cellSize;
export const wellHeight = VISIBLE_ROWS * cellSize;
export const railSize = 0.09;
export const subjectWidth = wellWidth + 2 * railSize;
export const subjectHeight = wellHeight + 2 * railSize;
export const floorY = boardOrigin.y - railSize - 0.32;
export const FLASH_MS = 340;
export const CELL_BODY = cellSize * 0.92;
export const CELL_CORE = cellSize * 0.56;

// Palette (§6.1): obsidian cabinet, ion-blue cells, warm-white active piece,
// orange heat, red overload, gold quad clear. Piece hues stay saturated and
// separate by value as well as hue.
export const OBSIDIAN = "#0a0c14";
export const ION = "#36c8ff";
export const WARM_WHITE = "#fff1d6";
export const HEAT_ORANGE = "#ff8a2a";
export const OVERLOAD_RED = "#ff3048";
export const QUAD_GOLD = "#ffc934";
export const pieceColors: Record<Piece, AuraColor> = {
  I: "#4fe3ff",
  J: "#3d6dff",
  L: "#ff9233",
  O: "#ffd23f",
  S: "#2ee68f",
  T: "#b45cff",
  Z: "#ff3f6c"
};

// ------------------------------------------------------------ framing --

/** Camera pose per viewport: landscape shows the whole cabinet; portrait tightens on the well and lifts it clear of the touch controls. */
export interface ReactorFraming {
  readonly position: AuraVec3;
  readonly target: AuraVec3;
  readonly orthographicSize: number;
  readonly portrait: boolean;
}
export const ORTHOGRAPHIC_SIZE = 3.85;
const CAMERA_OFFSET: AuraVec3 = [2.4, 1.55, 9.2];
export function framingFor(aspect: number): ReactorFraming {
  const portrait = aspect < 0.9;
  // Portrait: the well spans ~58% of the screen height between the HUD row and the objective above the touch buttons.
  const orthographicSize = portrait ? Math.max(4.85, 2.2 / Math.max(0.3, aspect)) : ORTHOGRAPHIC_SIZE;
  const ty = portrait ? boardCenterY - 1.05 : boardCenterY + 0.12;
  const target: AuraVec3 = [0, ty, 0];
  return { position: [CAMERA_OFFSET[0] * (portrait ? 0.45 : 1), ty + CAMERA_OFFSET[1], CAMERA_OFFSET[2]], target, orthographicSize, portrait };
}

/** Hold and next bays: beside the well in landscape, in the top band (flanking the core vessel) in portrait. */
export function bayLayout(portrait: boolean): { hold: { position: AuraVec3; scale: number }; next: { position: AuraVec3; scale: number } } {
  return portrait
    ? { hold: { position: [-1.66, boardTop - 0.55, 0.15], scale: 0.6 }, next: { position: [1.66, boardTop - 0.82, 0.15], scale: 0.6 } }
    : { hold: { position: [-2.12, boardTop - 0.42, 0.1], scale: 1 }, next: { position: [2.12, boardTop - 0.86, 0.1], scale: 1 } };
}

// ---------------------------------------------------------- materials --

const mat = {
  obsidian: material.powderCoat({ name: "obsidian powder coat", color: "#0c0f19", roughness: 0.32, metalness: 0.24, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
  panel: material.powderCoat({ name: "inset panel", color: "#141a28", roughness: 0.48, metalness: 0.3 }),
  gunmetal: material.castIron({ name: "gunmetal", color: "#2b3242", roughness: 0.44, metalness: 0.86, envMapIntensity: 1.1 }),
  steel: material.turnedMetal({ name: "machined steel", color: "#8b97aa", roughness: 0.22 }),
  titanium: material.anodizedTitanium({ name: "anodized reactor titanium", color: "#7289a8", roughness: 0.22, iridescence: 0.9, envMapIntensity: 1.5 }),
  copper: material.turnedMetal({ name: "coil copper", color: "#c8703c", roughness: 0.26 }),
  rubber: material.rubber({ name: "black rubber", color: "#0d0f14" }),
  hazard: material.powderCoat({ name: "hazard enamel", color: "#ff8a2a", roughness: 0.38, metalness: 0.12 }),
  glass: material.glass({ name: "containment glass", color: "#bfeeff", opacity: 0.18, roughness: 0.03 }),
  wall: material.powderCoat({ name: "bay wall", color: "#0a0d16", roughness: 0.58, metalness: 0.25, clearcoat: 0.25 }),
  floor: material.diamondPlate({ name: "reactor deck", color: "#0b0e17", roughness: 0.3, metalness: 0.88, envMapIntensity: 1.2 }),
  ion: material.neon({ name: "ion strip", color: ION, emissive: ION, emissiveIntensity: 2.2 }),
  ionDim: material.neon({ name: "ion trim", color: "#1c5f86", emissive: ION, emissiveIntensity: 0.35 }),
  grid: material.neon({ name: "well grid", color: "#13243a", emissive: "#2a5c8c", emissiveIntensity: 0.5 }),
  screen: material.neon({ name: "console screen", color: "#0b2236", emissive: "#3fb6ff", emissiveIntensity: 1.4 }),
  label: material.neon({ name: "bay label", color: "#9fdcff", emissive: "#9fdcff", emissiveIntensity: 0.55 })
} satisfies Record<string, AuraMaterialSpec>;

/** Aura3D 6.4.2 glowing reactor containment force-field behind the playfield well. */
export const REACTOR_FORCE_FIELD = material.forceField({
  pattern: "hex",
  color: ION,
  opacity: 0.44,
  fresnelPower: 2.0,
  patternScale: 18,
  depthIntersect: false,
  rippleSpeed: 6.2,
  rippleDuration: 0.7
});

/** Aura3D 6.4.2 `material.lavaCrust` — molten containment ring crowning the reactor core vessel. */
const REACTOR_LAVA_CRUST = material.lavaCrust({
  flowSpeed: 0.72,
  crustRatio: 0.44,
  temperatureK: 1750,
  scale: 3.6
});

/** Aura3D 6.4.2 `material.iceCrystal` — cryo-coolant crystal cells flanking the reactor chamber. */
const REACTOR_CRYO_CRYSTAL = material.iceCrystal({
  crackDepth: 0.65,
  frostAmount: 0.36,
  subsurfaceColor: "#58dcff",
  bubbles: 0.5,
  ior: 1.31
});

/** Aura3D 6.4.2 `material.bioluminescent` — pulsing coolant conduits feeding the reactor frame. */
const REACTOR_COOLANT_CONDUIT = material.bioluminescent({
  pulseHz: 0.85,
  veinColor: "#36e2ff",
  baseColor: "#0a2238",
  translucency: 0.58,
  scale: 3.4
});

/** Aura3D 6.4.2 `material.dissolve` — glowing edge-burn dissolve sweep driven by line-clear flash progress. */
const REACTOR_LINE_DISSOLVE = material.dissolve({
  progress: 0.99,
  mode: "vertical",
  baseColor: "#14385c",
  edgeColor: "#ff9233",
  edgeWidth: 0.14,
  emberIntensity: 5.0,
  noiseScale: 4.8,
  verticalRange: [-1.0, 1.0]
});

/** Aura3D 6.4.2 `text.gpu` — live GPU Slug/MSDF layout backing the forward-facing 3D reactor status readout. */
export const REACTOR_STATUS_GPU_TEXT = text.gpu({
  content: "CORE 00-24 L1",
  backend: "slug",
  size: 0.24,
  color: "#4fe3ff",
  outlineColor: "#05070c",
  align: "center",
  tabular: true,
  position: [0, boardTop + 1.12, -0.25]
});
export const REACTOR_STATUS_TEXT_NODE = "reactor-status-3d";
export const REACTOR_DISSOLVE_SWEEP_NODE = "reactor-dissolve-sweep";

/** Builds a detailed faceted torus containment ring (576 triangles) partitioned into a Cluster LOD DAG via `lod.meshlets`. */
function buildContainmentRingGeometry(majorR = 0.56, minorR = 0.085, radialSegs = 24, tubularSegs = 12) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= radialSegs; i += 1) {
    const u = i / radialSegs;
    const phi = u * Math.PI * 2;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    for (let j = 0; j <= tubularSegs; j += 1) {
      const v = j / tubularSegs;
      const theta = v * Math.PI * 2;
      const cosTheta = Math.cos(theta);
      const sinTheta = Math.sin(theta);
      const r = majorR + minorR * cosTheta;
      positions.push(r * cosPhi, minorR * sinTheta, r * sinPhi);
      normals.push(cosTheta * cosPhi, sinTheta, cosTheta * sinPhi);
      uvs.push(u * 3, v);
    }
  }
  const stride = tubularSegs + 1;
  for (let i = 0; i < radialSegs; i += 1) {
    for (let j = 0; j < tubularSegs; j += 1) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }
  return geometry.define({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices)
  });
}

/** Aura3D 6.4.2 `lod.meshlets` — Cluster LOD DAG reactor containment ring mounted directly around the core vessel. */
export const REACTOR_CONTAINMENT_MESHLETS = lod.meshlets(buildContainmentRingGeometry(), {
  name: "reactor-containment-meshlets",
  material: REACTOR_LAVA_CRUST,
  position: [0, boardTop + 0.34, -0.55],
  castShadow: false,
  receiveShadow: true
});

/** Aura3D 6.4.2 refractive shockwave ring fired on every line clear. */
export const REACTOR_LINE_SHOCKWAVE = effects.shockwave({
  name: "reactor-v64-shockwave",
  origin: [0, -500, 0],
  maxRadius: 3.9,
  distortion: 0.4,
  duration: 0.58,
  ringWidth: 0.15,
  chromaticSplit: 0.24,
  tint: ION
});
REACTOR_LINE_SHOCKWAVE.update(1.0);

const RB = { radius: 0.08, widthSegments: 3 } as const;

/** A bevelled box sized in metres. */
function rb(name: string, size: AuraVec3, m: AuraMaterialSpec, position: AuraVec3, extra: { castShadow?: boolean; rotation?: AuraVec3 } = {}) {
  const node = primitives.roundedBox({ name, size, material: m, params: RB, castShadow: extra.castShadow ?? true, receiveShadow: true }).position(...position);
  return extra.rotation ? node.rotation(...extra.rotation) : node;
}
function box(name: string, size: AuraVec3, m: AuraMaterialSpec, position: AuraVec3, castShadow = false) {
  return primitives.box({ name, material: m, castShadow, receiveShadow: true }).position(...position).scale(size);
}
function cyl(name: string, diameter: number, height: number, m: AuraMaterialSpec, position: AuraVec3, castShadow = true) {
  return primitives.cylinder({ name, material: m, castShadow, receiveShadow: true, params: { radialSegments: 40 } }).position(...position).scale([diameter, height, diameter]);
}
function ring(name: string, size: number, m: AuraMaterialSpec, position: AuraVec3, rotation: AuraVec3 = [Math.PI / 2, 0, 0], tube = 0.06) {
  return primitives.torus({ name, material: m, castShadow: false, params: { tube, radialSegments: 64, tubularSegments: 16 } }).position(...position).rotation(...rotation).scale(size);
}

// ------------------------------------------------------------ cabinet --

export const HOUSING_X = 3.6;
const HOUSING_Z = -0.95;
const HOUSING_BODY: AuraVec3 = [1.4, 3.3, 1.2];
/** Front face z of the housing bodies (scan lines and vents sit just proud of it). */
export const HOUSING_FRONT = HOUSING_Z + HOUSING_BODY[2] / 2;
export const VENT_SLATS = 6;

/** Heat gauge fill: the tube spans 2.2 m on the housing's well-facing flank; the fill grows up from its foot. */
export const GAUGE_MAX = 2.1;
export function gaugeFillPosition(side: -1 | 1, length: number): AuraVec3 {
  const bodyY = floorY + 0.36 + HOUSING_BODY[1] / 2;
  return [side * HOUSING_X - side * 0.74, bodyY - 1.05 + length / 2, HOUSING_Z + 0.3];
}

/** Scan line height on a housing panel for a 0..1 sweep phase (top to bottom). */
export function scanLineY(phase: number): number {
  const bodyY = floorY + 0.36 + HOUSING_BODY[1] / 2;
  return bodyY + 1.2 - phase * 2.4;
}

/** Procedural set parts by kind (evidence + the art-direction test). */
export const REACTOR_PARTS = ["housing", "coil-stack", "core-vessel", "control-console", "warning-pylon", "well-frame", "hold-bay", "next-bay", "deck", "bay-wall"] as const;

function housing(side: -1 | 1): AuraNodeInput[] {
  const id = side < 0 ? "left" : "right";
  const x = side * HOUSING_X;
  const baseY = floorY + 0.36;
  const bodyY = baseY + HOUSING_BODY[1] / 2;
  const front = HOUSING_Z + HOUSING_BODY[2] / 2;
  const top = baseY + HOUSING_BODY[1];
  const nodes: AuraNodeInput[] = [
    rb(`housing ${id} plinth`, [1.72, 0.36, 1.5], mat.gunmetal, [x, floorY + 0.18, HOUSING_Z]),
    primitives.roundedBox({
      name: `housing ${id} body`,
      size: HOUSING_BODY,
      material: material.custom(temperedMetalSpec()),
      params: RB,
      castShadow: true,
      receiveShadow: true
    }).position(x, bodyY, HOUSING_Z).runtime(game.runtimeNode(`housing-body-${id}`, { tags: ["housing", "sim-driven"] })),
    rb(`housing ${id} cap`, [1.56, 0.2, 1.34], mat.gunmetal, [x, top + 0.1, HOUSING_Z]),
    box(`housing ${id} lower band`, [1.46, 0.07, 1.26], mat.steel, [x, baseY + 0.5, HOUSING_Z]),
    box(`housing ${id} upper band`, [1.46, 0.07, 1.26], mat.steel, [x, top - 0.36, HOUSING_Z]),
    box(`housing ${id} inset panel`, [1.02, 2.5, 0.05], mat.panel, [x, bodyY + 0.05, front + 0.02]),
    // Warm Nixie-tube industrial filament columns framing the reactor tower discharge vents
    primitives.cylinder({
      name: `housing ${id} nixie column`,
      material: material.custom(nixieTubeSpec()),
      castShadow: false,
      receiveShadow: false,
      params: { radialSegments: 24 }
    }).position(x + side * 0.58, bodyY + 0.05, front + 0.06).scale([0.13, 2.25, 0.13])
      .runtime(game.runtimeNode(`nixie-${id}`, { tags: ["nixie", "sim-driven"] })),
    box(`housing ${id} ion strip a`, [0.035, 2.3, 0.03], mat.ion, [x - 0.44, bodyY + 0.05, front + 0.05]),
    box(`housing ${id} ion strip b`, [0.035, 2.3, 0.03], mat.ion, [x + 0.44, bodyY + 0.05, front + 0.05]),
    // Heat gauge: a glass tube on the well-facing flank whose ion fill rises with core heat.
    cyl(`housing ${id} heat gauge tube`, 0.17, 2.2, mat.glass, [x - side * 0.74, bodyY, HOUSING_Z + 0.3], false),
    cyl(`housing ${id} heat gauge cap top`, 0.22, 0.08, mat.steel, [x - side * 0.74, bodyY + 1.12, HOUSING_Z + 0.3]),
    cyl(`housing ${id} heat gauge cap bottom`, 0.22, 0.08, mat.steel, [x - side * 0.74, bodyY - 1.12, HOUSING_Z + 0.3]),
    cyl(`housing ${id} heat gauge fill`, 0.11, 0.2, material.neon({ color: ION, emissive: ION, emissiveIntensity: 1.2 }), gaugeFillPosition(side, 0.2), false)
      .runtime(game.runtimeNode(`gauge-${id}`, { tags: ["gauge", "sim-driven"] }))
  ];
  // Ion scan line: sweeps down the inset panel continuously (ambient set motion, never a gameplay cue).
  nodes.push(
    box(`housing ${id} scan line`, [0.9, 0.025, 0.02], mat.ion, [x, bodyY, front + 0.08]).runtime(game.runtimeNode(`scan-${id}`, { tags: ["scan", "sim-driven"] }))
  );
  // Discharge vents: slats across the inset panel that flare on every line clear.
  for (let i = 0; i < VENT_SLATS; i += 1) {
    nodes.push(
      rb(`housing ${id} vent slat ${i}`, [0.78, 0.075, 0.06], ventMaterial(0, false), [x, bodyY - 0.95 + i * 0.3, front + 0.06], { castShadow: false })
        .runtime(game.runtimeNode(`vent-${id}-${i}`, { tags: ["vent", "sim-driven"] }))
    );
  }
  // Coil stack on the cap: a spinning group (struts make the turn visible) with copper windings round an ion core.
  const coilChildren: AuraNodeInput[] = [
    cyl(`coil ${id} lower flange`, 0.98, 0.07, mat.titanium, [0, 0.04, 0]),
    cyl(`coil ${id} upper flange`, 0.98, 0.07, mat.titanium, [0, 0.98, 0]),
    cyl(`coil ${id} spindle`, 0.3, 0.96, mat.titanium, [0, 0.5, 0]),
    ...Array.from({ length: 5 }, (_, i) => ring(`coil ${id} winding ${i}`, 0.86, mat.copper, [0, 0.18 + i * 0.16, 0], [Math.PI / 2, 0, 0], 0.075)),
    ...Array.from({ length: 4 }, (_, i) => {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      return box(`coil ${id} strut ${i}`, [0.06, 0.94, 0.06], mat.gunmetal, [Math.cos(a) * 0.46, 0.5, Math.sin(a) * 0.46], true);
    })
  ];
  nodes.push(
    group(`coil stack ${id}`, coilChildren, { position: [x, top + 0.2, HOUSING_Z] }).runtime(game.runtimeNode(`coil-${id}`, { tags: ["coil", "sim-driven"] })),
    // Aura3D 6.4.2 `material.bioluminescent` — pulsing vertical coolant conduit running along the inner flank of each housing
    cyl(`housing ${id} coolant conduit`, 0.11, 3.1, REACTOR_COOLANT_CONDUIT, [x - side * 0.86, bodyY + 0.08, HOUSING_Z + 0.08], false),
    // Aura3D 6.4.2 `material.iceCrystal` — flanking cryo-coolant crystal cell seated beside the reactor chamber below the side bays
    cyl(`cryo cell ${id} pedestal`, 0.44, 0.22, mat.gunmetal, [side * 2.12, floorY + 0.11, -0.45], false),
    primitives.cylinder({
      name: `cryo cell ${id} crystal`,
      material: REACTOR_CRYO_CRYSTAL,
      castShadow: false,
      receiveShadow: true,
      params: { radialSegments: 6 }
    }).position(side * 2.12, floorY + 1.05, -0.45).scale([0.34, 1.68, 0.34]),
    primitives.sphere({
      name: `cryo cell ${id} crown`,
      material: REACTOR_CRYO_CRYSTAL,
      castShadow: false,
      receiveShadow: false,
      params: { widthSegments: 8, heightSegments: 6 }
    }).position(side * 2.12, floorY + 1.94, -0.45).scale([0.28, 0.32, 0.28]),
    primitives.cylinder({
      name: `coil ${id} ion core`,
      material: material.custom(nixieTubeSpec()),
      castShadow: false,
      receiveShadow: false,
      params: { radialSegments: 24 }
    }).position(x, top + 0.7, HOUSING_Z).scale([0.22, 1.02, 0.22])
      .runtime(game.runtimeNode(`coil-glow-${id}`, { tags: ["coil", "sim-driven"] }))
  );
  return nodes;
}

/** The containment vessel crowning the well: glass shell, pulsing ion core, gyro rings on a cradle. */
export const CORE_POSITION: AuraVec3 = [0, boardTop + 0.64, -0.55];
function coreVessel(): AuraNodeInput[] {
  const [cx, cy, cz] = CORE_POSITION;
  return [
    cyl("core cradle", 0.96, 0.12, mat.gunmetal, [cx, cy - 0.46, cz]),
    cyl("core cradle collar", 0.6, 0.1, mat.titanium, [cx, cy - 0.38, cz]),
    // Aura3D 6.4.2 `material.bioluminescent` — pulsing bioluminescent coolant conduits feeding the reactor core
    cyl("core conduit left", 0.08, 0.52, REACTOR_COOLANT_CONDUIT, [cx - 0.36, boardTop + railSize + 0.2, cz + 0.2], false),
    cyl("core conduit right", 0.08, 0.52, REACTOR_COOLANT_CONDUIT, [cx + 0.36, boardTop + railSize + 0.2, cz + 0.2], false),
    // Aura3D 6.4.2 `material.lavaCrust` — glowing molten containment ring seated around the core vessel base
    ring("core molten containment ring", 1.12, REACTOR_LAVA_CRUST, [cx, cy - 0.22, cz], [Math.PI / 2, 0, 0], 0.08),
    // Aura3D 6.4.2 `text.gpu` + forward-facing SDF `text3D` — live reactor core status readout facing the camera
    text3D(REACTOR_STATUS_GPU_TEXT.layout.content, {
      name: REACTOR_STATUS_TEXT_NODE,
      backend: "sdf",
      sdfGlyphAtlas: "shared",
      sdfOcclusion: "show",
      size: 0.24,
      depth: 0.02,
      material: material.emissive({ color: "#4fe3ff", emissive: "#4fe3ff", emissiveIntensity: 0.85, practical: true }),
      castShadow: false
    }).position(cx, boardTop + 1.12, -0.25)
      .runtime(game.runtimeNode(REACTOR_STATUS_TEXT_NODE, { tags: ["core", "sim-driven"] })),
    primitives.sphere({ name: "core glass shell", material: mat.glass, castShadow: false, params: { widthSegments: 48, heightSegments: 32 } }).position(cx, cy, cz).scale(0.74),
    primitives.sphere({ name: "core ion heart", material: material.neon({ color: ION, emissive: ION, emissiveIntensity: 1.6 }), castShadow: false, params: { widthSegments: 32, heightSegments: 24 } })
      .position(cx, cy, cz)
      .scale(0.34)
      .runtime(game.runtimeNode("core-heart", { tags: ["core", "sim-driven"] })),
    cyl("core cap", 0.3, 0.1, mat.titanium, [cx, cy + 0.4, cz]),
    group("core vessel", [
      ring("core gyro ring outer", 0.98, mat.titanium, [0, 0, 0], [0, 0, 0], 0.045),
      ring("core gyro ring inner", 0.86, mat.copper, [0, 0, 0], [0, Math.PI / 2, 0], 0.05)
    ], { position: [cx, cy, cz] }).runtime(game.runtimeNode("core-vessel", { tags: ["core", "sim-driven"] }))
  ];
}

function controlConsole(side: -1 | 1): AuraNodeInput[] {
  const id = side < 0 ? "left" : "right";
  const x = side * 2.6;
  const z = 1.25;
  const buttons = instances.roundedBox({
    name: `console ${id} keys`,
    material: material.neon({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.8 }),
    params: RB,
    castShadow: false,
    instanceColorTarget: "both",
    transforms: Array.from({ length: 8 }, (_, i) => ({ position: [-0.36 + (i % 4) * 0.24, 0.05, 0.14 + Math.floor(i / 4) * 0.12] as AuraVec3, scale: [0.1, 0.04, 0.07] as AuraVec3 })),
    colors: ["#ff3f6c", "#ffd23f", "#2ee68f", "#4fe3ff", "#36c8ff", "#36c8ff", "#ff9233", "#36c8ff"]
  });
  return [
    group(`control console ${id}`, [
      rb(`console ${id} pedestal`, [1.12, 0.6, 0.66], mat.gunmetal, [0, 0.3, 0]),
      box(`console ${id} kick plate`, [1.0, 0.1, 0.02], mat.rubber, [0, 0.07, 0.34]),
      box(`console ${id} trim`, [1.06, 0.025, 0.02], mat.ion, [0, 0.58, 0.34]),
      group(`console ${id} desk`, [
        rb(`console ${id} desk top`, [1.22, 0.08, 0.76], mat.obsidian, [0, 0, 0]),
        box(`console ${id} screen`, [0.62, 0.012, 0.26], mat.screen, [0, 0.046, -0.14]),
        buttons
      ], { position: [0, 0.66, 0.02], rotation: [0.42, 0, 0] }),
      rb(`console ${id} hood`, [0.86, 0.36, 0.08], mat.obsidian, [0, 0.98, -0.32], { rotation: [-0.18, 0, 0] }),
      box(`console ${id} hood display`, [0.7, 0.24, 0.012], mat.screen, [0, 0.985, -0.275]).rotation(-0.18, 0, 0)
        .runtime(game.runtimeNode(`console-display-${id}`, { tags: ["console", "sim-driven"] }))
    ], { position: [x, floorY, z], rotation: [0, -side * 0.32, 0] })
  ];
}

function warningPylon(side: -1 | 1): AuraNodeInput[] {
  const id = side < 0 ? "left" : "right";
  const x = side * 5.05;
  const z = 0.9;
  const y0 = floorY;
  return [
    cyl(`pylon ${id} base`, 0.46, 0.1, mat.gunmetal, [x, y0 + 0.05, z]),
    cyl(`pylon ${id} post`, 0.16, 1.0, mat.gunmetal, [x, y0 + 0.6, z]),
    ...Array.from({ length: 4 }, (_, i) => cyl(`pylon ${id} hazard band ${i}`, 0.2, 0.1, i % 2 === 0 ? mat.hazard : mat.rubber, [x, y0 + 0.32 + i * 0.12, z])),
    cyl(`pylon ${id} lamp seat`, 0.26, 0.06, mat.steel, [x, y0 + 1.12, z]),
    primitives.sphere({ name: `pylon ${id} beacon`, material: material.neon({ color: HEAT_ORANGE, emissive: HEAT_ORANGE, emissiveIntensity: 1.8 }), castShadow: false })
      .position(x, y0 + 1.25, z)
      .scale(0.2)
      .runtime(game.runtimeNode(`beacon-${id}`, { tags: ["beacon", "sim-driven"] })),
    ring(`pylon ${id} beacon cage`, 0.3, mat.titanium, [x, y0 + 1.25, z], [Math.PI / 2, 0, 0], 0.05),
    cyl(`pylon ${id} cap`, 0.12, 0.05, mat.titanium, [x, y0 + 1.37, z])
  ];
}

function deckAndWall(): AuraNodeInput[] {
  const ribs = instances.box({
    name: "bay wall ribs",
    material: mat.gunmetal,
    castShadow: false,
    transforms: Array.from({ length: 15 }, (_, i) => ({ position: [-7 + i, 1.2, -2.9] as AuraVec3, scale: [0.12, 9, 0.16] as AuraVec3 }))
  });
  const wallLights = instances.box({
    name: "bay wall light lines",
    material: mat.ionDim,
    castShadow: false,
    transforms: [-1, 1].flatMap((s) => [0, 1, 2].map((i) => ({ position: [s * (5.2 + i * 0.5), 2.6 - i * 0.6, -2.8] as AuraVec3, scale: [0.03, 2.4, 0.02] as AuraVec3 })))
  });
  const deckLines = instances.box({
    name: "deck seams",
    material: mat.ionDim,
    castShadow: false,
    transforms: Array.from({ length: 7 }, (_, i) => ({ position: [-6 + i * 2, floorY + 0.002, 2] as AuraVec3, scale: [0.02, 0.004, 9.6] as AuraVec3 }))
  });
  return [
    box("reactor deck", [17, 0.1, 10], mat.floor, [0, floorY - 0.05, 2]),
    deckLines,
    box("bay wall", [17, 9.5, 0.2], mat.wall, [0, 1.3, -3.05]),
    ribs,
    wallLights,
    // Aura3D 6.4.2 glowing containment force-field wall backing the reactor playfield well.
    primitives.plane({ name: "reactor containment field", material: REACTOR_FORCE_FIELD, castShadow: false, receiveShadow: false })
      .position(0, boardCenterY, -0.44)
      .rotate(Math.PI / 2, 0, 0)
      .scale([wellWidth + 0.36, 1, wellHeight + 0.36])
      .runtime(game.runtimeNode("reactor-containment-field", { tags: ["reactor-fx"] })),
    // Well plinth: the well stands on a stepped base so it reads as part of the cabinet.
    rb("well plinth", [subjectWidth + 0.5, 0.3, 0.9], mat.gunmetal, [0, floorY + 0.15, -0.1]),
    box("well plinth light", [subjectWidth + 0.3, 0.025, 0.02], mat.ion, [0, floorY + 0.24, 0.36])
  ];
}

export function cabinetNodes(): AuraNodeInput[] {
  return [
    ...housing(-1),
    ...housing(1),
    ...coreVessel(),
    ...controlConsole(-1),
    ...controlConsole(1),
    ...warningPylon(-1),
    ...warningPylon(1),
    ...deckAndWall(),
    ...ventNodes()
  ];
}

/** Discharge vent strips either side of the well rails (they share the slat material). */
export function ventNodes(): AuraNodeInput[] {
  const halfW = subjectWidth / 2;
  return ([-1, 1] as const).map((side) =>
    primitives.box({ name: `discharge vents ${side < 0 ? "left" : "right"}`, material: ventMaterial(0, false), castShadow: false })
      .position(side * (halfW + 0.07), boardCenterY, 0.06)
      .scale([0.035, wellHeight * 0.94, 0.04])
      .runtime(game.runtimeNode(`vent-${side < 0 ? "left" : "right"}`, { tags: ["vent", "sim-driven"] }))
  );
}

export function ventMaterial(glow: number, quad: boolean, shimmer = 0) {
  const color = quad ? QUAD_GOLD : ION;
  return material.neon({ color, emissive: color, emissiveIntensity: 0.6 + glow * 2.8 + shimmer * 0.6 });
}

/** Core practical light at rest; the core "breathes" around it (coreAmbient). */
export const CORE_LIGHT_BASE = 2.2;
/** Core practical light orbit: centre and radius of the beacon sweep around the core vessel. */
export const CORE_LIGHT_CENTRE: readonly [number, number, number] = [0, boardTop + 0.9, 0.9];
export const CORE_LIGHT_ORBIT = 0.9;

/**
 * Continuous reactor-set motion from core heat (0..1), advanced by real frame time. The core vessel turns slowly, its
 * practical light sweeps round it like a rotating beacon (constant angular speed, so no frame is still) and breathes
 * on a triangle wave; the vents shimmer on the same phase. Everything speeds up as the stack heats. Amplitudes stay
 * below the discharge and overload flashes so the set never reads as a gameplay event (§4.2.7).
 */
export function coreAmbient(
  phase: number,
  spin: number,
  heat: number,
  dt: number,
  reduced: boolean,
  orbit = 0
): { phase: number; spin: number; orbit: number; light: number; lightPosition: [number, number, number]; shimmer: number } {
  const h = Math.max(0, Math.min(1, heat));
  const nextPhase = (phase + dt * (reduced ? 0.15 : 1.4 + h * 1.4)) % 1;
  const nextSpin = (spin + dt * (reduced ? 0.05 : 0.35 + h * 1.4)) % (Math.PI * 2);
  const nextOrbit = (orbit + dt * (reduced ? 0.2 : 3.4 + h * 2.4)) % (Math.PI * 2);
  const tri = 1 - Math.abs(nextPhase * 2 - 1); // 0..1..0
  const amp = reduced ? 0.08 : 0.4 + h * 0.2;
  const [cx, cy, cz] = CORE_LIGHT_CENTRE;
  return {
    phase: nextPhase,
    spin: nextSpin,
    orbit: nextOrbit,
    light: CORE_LIGHT_BASE * (1 - amp / 2 + amp * tri),
    lightPosition: [cx + Math.cos(nextOrbit) * CORE_LIGHT_ORBIT, cy, cz + Math.sin(nextOrbit) * CORE_LIGHT_ORBIT * 0.6],
    shimmer: (reduced ? 0.05 : 0.6) * tri
  };
}

// --------------------------------------------------------------- well --

export function boardFrameNodes(): AuraNodeInput[] {
  const railDepth = 0.24;
  const halfRail = railSize / 2;
  const rx = -boardOrigin.x + halfRail;
  const front = railDepth / 2 + 0.012;
  return [
    box("well backplate", [subjectWidth, subjectHeight, 0.06], material.powderCoat({ name: "well backplate", color: "#070910", roughness: 0.42, metalness: 0.35 }), [0, boardCenterY, -0.16]),
    rb("well rail left", [railSize, subjectHeight, railDepth], mat.gunmetal, [-rx, boardCenterY, 0], { castShadow: false }),
    rb("well rail right", [railSize, subjectHeight, railDepth], mat.gunmetal, [rx, boardCenterY, 0], { castShadow: false }),
    rb("well rail floor", [subjectWidth, railSize, railDepth], mat.gunmetal, [0, boardOrigin.y - halfRail, 0], { castShadow: false }),
    rb("well rail lintel", [subjectWidth, railSize, railDepth], mat.gunmetal, [0, boardTop + halfRail, 0], { castShadow: false }),
    box("well ion edge left", [0.02, wellHeight, 0.02], mat.ion, [-rx, boardCenterY, front]),
    box("well ion edge right", [0.02, wellHeight, 0.02], mat.ion, [rx, boardCenterY, front]),
    box("well ion edge floor", [wellWidth, 0.02, 0.02], mat.ion, [0, boardOrigin.y - halfRail, front]),
    box("well ion edge lintel", [wellWidth, 0.02, 0.02], mat.ion, [0, boardTop + halfRail, front]),
    ...([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([sx, sy], i) =>
      rb(`well corner cap ${i}`, [0.16, 0.16, 0.28], mat.steel, [sx * rx, sy < 0 ? boardOrigin.y - halfRail : boardTop + halfRail, 0], { castShadow: false })
    ),
    // Clean cell grid: hairline column and row guides on the backplate.
    instances.box({
      name: "well grid",
      material: mat.grid,
      castShadow: false,
      transforms: [
        ...Array.from({ length: BOARD_WIDTH - 1 }, (_, i) => ({
          position: [boardOrigin.x + (i + 1) * cellSize, boardCenterY, -0.125] as AuraVec3,
          scale: [0.006, wellHeight, 0.006] as AuraVec3
        })),
        ...Array.from({ length: VISIBLE_ROWS - 1 }, (_, i) => ({
          position: [0, boardOrigin.y + (i + 1) * cellSize, -0.125] as AuraVec3,
          scale: [wellWidth, 0.006, 0.006] as AuraVec3
        }))
      ]
    })
  ];
}

// -------------------------------------------------------------- cells --

/** Mid-value body tint of a piece colour: the bevel reads in the piece hue, the core glows above it. */
export function shade(color: AuraColor, factor = 0.58): AuraColor {
  const hex = String(color).replace("#", "");
  const ch = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * factor).toString(16).padStart(2, "0");
  return `#${ch(0)}${ch(2)}${ch(4)}`;
}

const CELL_PARAMS = { radius: 0.16, widthSegments: 3 } as const;
const CORE_PARAMS = { radius: 0.22, widthSegments: 2 } as const;
export const CORE_Z = CELL_BODY * 0.42;

// Settled cells: a bevelled lacquer body plus an inset emissive core, two
// instanced meshes (one draw each) updated in place on every lock.
export function settledTransforms(board: Board): { body: AuraTransformSpec[]; core: AuraTransformSpec[]; colors: AuraColor[] } {
  const body: AuraTransformSpec[] = [];
  const core: AuraTransformSpec[] = [];
  const colors: AuraColor[] = [];
  for (let y = HIDDEN_ROWS; y < BOARD_HEIGHT; y += 1) {
    for (let x = 0; x < BOARD_WIDTH; x += 1) {
      const cell = board[y]?.[x];
      if (!cell) continue;
      const [px, py] = cellPosition(x, y);
      body.push({ position: [px, py, 0], scale: [CELL_BODY, CELL_BODY, CELL_BODY] });
      core.push({ position: [px, py, CORE_Z], scale: [CELL_CORE, CELL_CORE, 0.035] });
      colors.push(pieceColors[cell]);
    }
  }
  if (body.length === 0) {
    body.push({ position: [0, -50, 0], scale: 0 });
    core.push({ position: [0, -50, 0], scale: 0 });
    colors.push(ION);
  }
  return { body, core, colors };
}

/** 6.0 pass 2: a faint self-glow in each cell's own hue (instance colour drives base and emissive) under the lacquer. */
export const cellBodyMaterial = material.clearcoat({ name: "cell lacquer", color: "#ffffff", roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.06, emissive: "#ffffff", emissiveIntensity: 0.28, practical: true });
export function cellCoreMaterial(intensity = 2.2) {
  return material.neon({ name: "cell core", color: "#ffffff", emissive: "#ffffff", emissiveIntensity: intensity });
}

/** 6.0 pass 2: settled cell hue factor (was the 0.58 default of `shade`). */
export const SETTLED_SHADE = 0.8;

export function settledNodes(board: Board): AuraNodeInput[] {
  const { body, core, colors } = settledTransforms(board);
  return [
    instances.roundedBox({
      name: "settled cell bodies",
      material: cellBodyMaterial,
      params: CELL_PARAMS,
      transforms: body,
      // 6.0 pass 2: settled lacquer at 0.8 of the piece hue (was 0.58): the stack reads as lit candy-coloured cells
      // under the 6.0 bloom and grade instead of a muddy band at the bottom of the well.
      colors: colors.map((c) => shade(c, SETTLED_SHADE)),
      instanceColorTarget: "both",
      castShadow: true,
      receiveShadow: true
    }).runtime(game.runtimeNode("settled-bodies", { tags: ["settled", "runtime"] })),
    instances.roundedBox({
      name: "settled cell cores",
      material: cellCoreMaterial(),
      params: CORE_PARAMS,
      transforms: core,
      colors,
      instanceColorTarget: "both",
      castShadow: false
    }).runtime(game.runtimeNode("settled-cores", { tags: ["settled", "runtime"] }))
  ];
}

/** Active piece body: the piece hue, a touch brighter than settled cells, with a faint glow so it leads the frame. */
export function activeBodyMaterial(kind: Piece) {
  const c = pieceColors[kind];
  return material.clearcoat({ name: `active ${kind} lacquer`, color: shade(c, 0.78), roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, emissive: c, emissiveIntensity: 0.5, practical: true });
}

export function activeNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  for (let index = 0; index < 4; index += 1) {
    nodes.push(
      primitives.roundedBox({ name: `active cell body ${index}`, material: activeBodyMaterial("I"), params: CELL_PARAMS, castShadow: true })
        .position(0, -50, 0.12)
        .scale(CELL_BODY)
        .runtime(game.runtimeNode(`active-body-${index}`, { tags: ["active-cell", "runtime"] })),
      primitives.roundedBox({ name: `active cell core ${index}`, material: material.neon({ color: WARM_WHITE, emissive: WARM_WHITE, emissiveIntensity: 1.25 }), params: CORE_PARAMS, castShadow: false })
        .position(0, -50, 0.12)
        .scale([CELL_CORE, CELL_CORE, 0.035])
        .runtime(game.runtimeNode(`active-core-${index}`, { tags: ["active-cell", "runtime"] })),
      primitives.roundedBox({ name: `ghost cell ${index}`, material: material.neon({ color: ION, emissive: ION, emissiveIntensity: 0.3, opacity: 0.22 }), params: CELL_PARAMS, castShadow: false })
        .position(0, -50, 0.02)
        .scale([CELL_BODY, CELL_BODY, 0.03])
        .runtime(game.runtimeNode(`ghost-${index}`, { tags: ["ghost", "runtime"] }))
    );
  }
  return nodes;
}

// ------------------------------------------------------------ effects --

export const SPARK_POOL = 72;
/**
 * Shortest time between two plasma rings. One ring is one rise and one fall over the stack; restarting it on every
 * clear of a fast run put four or more bright fronts a second over the same patch (flash check, WCAG 2.3.1).
 */
export const SHOCKWAVE_GAP_MS = 900;
/** Hard-drop streak: a faint column in the piece hue that fades out (k = 1 at the drop, 0 when gone). */
export function streakMaterial(color: AuraColor, k: number) {
  return material.neon({ name: "drop streak", color, emissive: color, emissiveIntensity: 0.25 * k, opacity: 0.14 * k });
}
export const STREAKS = 4;

export function dischargeBarMaterial(quad: boolean) {
  const color = quad ? QUAD_GOLD : ION;
  return material.neon({ name: "discharge bar", color, emissive: color, emissiveIntensity: quad ? 1.25 : 1.1, opacity: 0.8 });
}

export function flashNodes(): AuraNodeInput[] {
  return [
    // Fiery burn-dissolve row-clear fronts (paired GLSL+WGSL noise-threshold flame dissolve)
    ...Array.from({ length: 4 }, (_, index) =>
      primitives.box({ name: `discharge bar ${index}`, material: material.custom(burnDissolveSpec()), castShadow: false })
        .position(0, -50, 0.22)
        .scale([wellWidth, cellSize * 0.96, 0.05])
        .runtime(game.runtimeNode(`flash-row-${index}`, { tags: ["flash", "runtime"] }))
    ),
    // Aura3D 6.4.2 `material.dissolve` — glowing vertical edge-burn dissolve sweep synced to line-clear flash progress
    primitives.plane({ name: REACTOR_DISSOLVE_SWEEP_NODE, material: REACTOR_LINE_DISSOLVE, castShadow: false, receiveShadow: false })
      .position(0, -50, 0.26)
      .rotate(Math.PI / 2, 0, 0)
      .scale([wellWidth * 1.04, 1, cellSize * 3.2])
      .runtime(game.runtimeNode(REACTOR_DISSOLVE_SWEEP_NODE, { tags: ["flash", "runtime"] })),
    // Spark pool: one instanced draw, transforms rewritten each frame while sparks live (with 3D depth bounce off deck).
    instances.roundedBox({
      name: "discharge sparks",
      material: material.neon({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 2.1 }),
      params: CORE_PARAMS,
      castShadow: false,
      instanceColorTarget: "both",
      transforms: Array.from({ length: SPARK_POOL }, () => ({ position: [0, -50, 0] as AuraVec3, scale: 0 })),
      colors: Array.from({ length: SPARK_POOL }, () => ION)
    }).runtime(game.runtimeNode("sparks", { tags: ["spark", "runtime"] })),
    // Cyan/amber dual-band plasma discharge shockwave plane facing the camera
    primitives.plane({ name: "quad shockwave", material: material.custom(plasmaShockwaveSpec()), castShadow: false, receiveShadow: false })
      .position(0, -50, 0.34)
      .rotate(Math.PI / 2, 0, 0)
      .scale([0.01, 1, 0.01])
      .runtime(game.runtimeNode("shockwave", { tags: ["flash", "runtime"] })),
    // Aura3D 6.4.2 refractive shockwave ring for line-clear discharges.
    (() => {
      const shockNode = REACTOR_LINE_SHOCKWAVE.toJSON();
      const swU = REACTOR_LINE_SHOCKWAVE.shockwave.getUniforms();
      const shockMat = shockNode.material?.kind === "custom" && shockNode.material.custom
        ? {
            ...shockNode.material,
            custom: {
              ...shockNode.material.custom,
              uniforms: {
                ...shockNode.material.custom.uniforms,
                u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
                u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
              }
            }
          }
        : shockNode.material;
      return { ...shockNode, material: shockMat, frustumCulled: false, runtime: game.runtimeNode("reactor-v64-shockwave", { tags: ["flash", "runtime"] }) };
    })(),
    // Hard-drop streaks: one per piece column, fading from the drop start to the landing cell.
    ...Array.from({ length: STREAKS }, (_, index) =>
      primitives.box({ name: `drop streak ${index}`, material: streakMaterial(ION, 1), castShadow: false })
        .position(0, -50, -0.02)
        .scale([cellSize * 0.5, 1, 0.01])
        .runtime(game.runtimeNode(`streak-${index}`, { tags: ["streak", "runtime"] }))
    )
  ];
}

// --------------------------------------------------------------- bays --

export const NEXT_COUNT = 3;
export const BAY_CELL = 0.11;

function bayFrame(prefix: string, w: number, h: number, label: string): AuraNodeInput[] {
  return [
    rb(`${prefix} frame`, [w, h, 0.1], mat.gunmetal, [0, 0, 0], { castShadow: false }),
    box(`${prefix} glass`, [w - 0.1, h - 0.14, 0.02], mat.panel, [0, -0.02, 0.05]),
    box(`${prefix} lintel light`, [w - 0.14, 0.022, 0.02], mat.ion, [0, h / 2 - 0.09, 0.065]),
    text3D(label, { name: `${prefix} label`, size: 0.1, depth: 0.012, material: mat.label, castShadow: false }).position(0, h / 2 + 0.1, 0.02)
  ];
}

export function holdNodes(): AuraNodeInput[] {
  const { hold } = bayLayout(false);
  return [
    group("hold bay", [
      ...bayFrame("hold bay", 0.74, 0.62, "HOLD"),
      ...Array.from({ length: 4 }, (_, index) =>
        primitives.roundedBox({ name: `hold cell ${index}`, material: activeBodyMaterial("I"), params: CELL_PARAMS, castShadow: false })
          .position(0, -50, 0.1)
          .scale(BAY_CELL)
          .runtime(game.runtimeNode(`hold-cell-${index}`, { tags: ["hold", "runtime"] }))
      )
    ], { position: hold.position }).runtime(game.runtimeNode("hold-bay", { tags: ["hold", "runtime"] })),
    group("next bay", [
      ...bayFrame("next bay", 0.74, 1.5, "NEXT"),
      ...Array.from({ length: NEXT_COUNT * 4 }, (_, index) =>
        primitives.roundedBox({ name: `next cell ${index}`, material: activeBodyMaterial("I"), params: CELL_PARAMS, castShadow: false })
          .position(0, -50, 0.1)
          .scale(BAY_CELL)
          .runtime(game.runtimeNode(`next-cell-${index}`, { tags: ["next", "runtime"] }))
      )
    ], { position: bayLayout(false).next.position }).runtime(game.runtimeNode("next-bay", { tags: ["next", "runtime"] }))
  ];
}

/** Bay-local centre of a preview slot: the hold bay has one; the next bay stacks NEXT_COUNT top to bottom. */
export function baySlotCentre(bay: "hold" | "next", slot: number): [number, number] {
  return bay === "hold" ? [0, -0.03] : [0, 0.42 - slot * 0.44];
}

/** Bay cell scale per slot: the first next piece is drawn full size, later ones smaller. */
export function baySlotCell(bay: "hold" | "next", slot: number): number {
  return bay === "hold" || slot === 0 ? BAY_CELL : BAY_CELL * 0.8;
}

// -------------------------------------------------------------- scene --

export function buildScene(board: Board) {
  const frame = framingFor(16 / 9);
  return scene()
    .add(looks.preset(LOOK_ID, {
      hdri: "hangar_interior",
      environmentIntensity: 0.25,
      background: "#05070c",
      exposureEv: 0.05,
      // 6.0 pass 2: deeper contrast and richer neon saturation.
      grade: { contrast: 1.22, saturation: 1.24, temperature: -0.04 },
      // 6.3.0 glare control: keep rich neon glow on jewel cells & ion strips while capping peak bloom luminance at 9
      // so stacked rows and discharges never wash out the active tetromino silhouette.
      post: { bloom: { intensity: 1.18, threshold: 0.92, knee: 0.42, scatter: 0.68, clampLuminance: 9 } },
      key: { intensity: 1.9, shadow: { softness: 4, fit: { center: [0, boardCenterY, -0.4], extent: [7.5, 4.6], depth: 14 } } },
      rim: { color: ION, intensity: 0.9, azimuthDeg: 160 }
    }))
    // 6.3.0 polish: multi-bounce finite-thickness AO deepens cabinet seams & stacked jewel cell contacts without
    // chalking crevices, paired with cool ion-core indirect bounce across the bay wall and copper coil stacks.
    .add(effects.ambientOcclusion({ name: "reactor ao", intensity: 2.0, radius: 0.55, thickness: 0.26, falloff: 0.72, multiBounce: true }))
    .add(effects.indirectLight({ name: "reactor core bounce", radius: 2.2, intensity: 0.34, depthCutoff: 0.12, diffuseColor: "#9ee8ff", probeColor: "#141d2e" }))
    .add(effects.contactShadows({ intensity: 1, length: 0.6, thickness: 0.2, steps: 16 }))
    .add(effects.vignette({ name: "reactor bay vignette", intensity: 0.28, smoothness: 2.2 }))
    .add(lights.point({ name: "core vessel practical", color: ION, intensity: CORE_LIGHT_BASE, position: [...CORE_LIGHT_CENTRE] }).runtime(game.runtimeNode("core-light", { tags: ["core", "sim-driven"] })))
    .add(
      prefabs.neonSign({
        id: "reactor-bay-marquee",
        name: "reactor-bay-marquee",
        text: "REACTOR",
        color: ION,
        flicker: "steady",
        emissive: 5.2,
        letterHeight: 0.46,
        tubeRadius: 0.019,
        backingFrame: true,
        tubeLight: false,
        seed: 6471
      }).position(0, boardTop + 1.56, -2.84)
    )
    .add(REACTOR_CONTAINMENT_MESHLETS)
    .addMany([...cabinetNodes(), ...boardFrameNodes(), ...settledNodes(board), ...activeNodes(), ...flashNodes(), ...holdNodes()])
    .camera(camera.orthographic({ position: frame.position, target: frame.target, orthographicSize: frame.orthographicSize }));
}

export function cellPosition(x: number, y: number): [number, number] {
  return [boardOrigin.x + (x + 0.5) * cellSize, boardOrigin.y + (VISIBLE_ROWS - (y - HIDDEN_ROWS) - 0.5) * cellSize];
}
