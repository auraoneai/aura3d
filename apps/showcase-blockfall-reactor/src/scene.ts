// Blockfall Reactor scene: the reactor cabinet assembly (typed idol assets)
// around the 10x20 well, plus the procedural board surfaces. Side-effect
// free, so the art-direction test can audit the authored scene without
// mounting the game.
import {
  camera,
  game,
  instances,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  type AuraColor,
  type AuraNodeInput,
  type AuraTransformSpec
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BOARD_HEIGHT, BOARD_WIDTH, HIDDEN_ROWS, VISIBLE_ROWS, type Board, type Piece } from "./sim";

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
// Near-orthographic three-quarter front: the whole cabinet plus a margin so
// the 10x20 well sits centred at ~0.6 of screen height.
export const ORTHOGRAPHIC_SIZE = 3.55;
export const FLASH_MS = 340;
export const CELL_BODY = cellSize * 0.9;
export const CELL_CORE = cellSize * 0.5;

// Palette (§6.1): obsidian cabinet, ion-blue cells, warm-white active piece,
// orange heat, red overload, gold quad clear. Piece hues stay saturated and
// separate by value as well as hue (the I piece is the brightest).
export const OBSIDIAN = "#0a0c14";
export const ION = "#36c8ff";
export const WARM_WHITE = "#fff1d6";
export const HEAT_ORANGE = "#ff8a2a";
export const OVERLOAD_RED = "#ff3048";
export const QUAD_GOLD = "#ffc934";
export const pieceColors: Record<Piece, AuraColor> = {
  I: "#5ee6ff",
  J: "#3d7bff",
  L: "#ff9d3a",
  O: "#ffd84a",
  S: "#3cf0a4",
  T: "#c278ff",
  Z: "#ff4f7a"
};

export const CABINET_ASSETS = ["reactorCabinet", "reactorCoreVessel", "reactorCoil", "reactorConsole", "reactorWarningPylon"] as const;

// Cabinet housings: the source is 2.623 x 3.3 x 2.887 m; at HOUSING_HEIGHT the
// footprint is scaled by HOUSING_HEIGHT / 3.3. Each housing stands outside the
// well rails and behind the backplate, so no part of it covers a cell at the
// three-quarter camera (screen x of its inner front edge stays beyond the rail).
export const HOUSING_HEIGHT = 4.8;
const HOUSING_HALF_WIDTH = (2.623 * HOUSING_HEIGHT) / 3.3 / 2;
const HOUSING_HALF_DEPTH = (2.887 * HOUSING_HEIGHT) / 3.3 / 2;
export const HOUSING_X = subjectWidth / 2 + HOUSING_HALF_WIDTH + 0.2;
export const HOUSING_Z = 0.22 - HOUSING_HALF_DEPTH;

export function cabinetNodes(): AuraNodeInput[] {
  const halfW = subjectWidth / 2;
  return [
    // Reactor cabinet housings stand either side of the well, set back so the
    // whole 10x20 well stays clear; the core vessel sits above it as the
    // containment the discharges feed, and the coils crown the housings.
    model(assets.reactorCabinet, { name: "reactor cabinet housing left", role: "setDressing", scaleMode: "fit", targetHeight: HOUSING_HEIGHT, castShadow: true, receiveShadow: true })
      .position(-HOUSING_X, floorY, HOUSING_Z),
    model(assets.reactorCabinet, { name: "reactor cabinet housing right", role: "setDressing", scaleMode: "fit", targetHeight: HOUSING_HEIGHT, castShadow: true, receiveShadow: true })
      .position(HOUSING_X, floorY, HOUSING_Z),
    model(assets.reactorCoreVessel, { name: "reactor core vessel", role: "setDressing", scaleMode: "fit", targetHeight: 1.25, castShadow: true, receiveShadow: true })
      .position(0, boardTop + railSize + 0.08, -0.45)
      .runtime(game.runtimeNode("core-vessel", { tags: ["core", "sim-driven"] })),
    model(assets.reactorCoil, { name: "reactor coil left", role: "setDressing", scaleMode: "fit", targetMaxDimension: 0.78, castShadow: true })
      .position(-HOUSING_X, floorY + HOUSING_HEIGHT, HOUSING_Z)
      .runtime(game.runtimeNode("coil-left", { tags: ["coil", "sim-driven"] })),
    model(assets.reactorCoil, { name: "reactor coil right", role: "setDressing", scaleMode: "fit", targetMaxDimension: 0.78, castShadow: true })
      .position(HOUSING_X, floorY + HOUSING_HEIGHT, HOUSING_Z)
      .runtime(game.runtimeNode("coil-right", { tags: ["coil", "sim-driven"] })),
    // Console stands front-left, clear of the well's bottom rows.
    model(assets.reactorConsole, { name: "reactor control console", role: "setDressing", scaleMode: "fit", targetMaxDimension: 1.2, castShadow: true, receiveShadow: true })
      .position(-halfW - 1.05, floorY, 1.35)
      .rotation(0, 0.35, 0),
    model(assets.reactorWarningPylon, { name: "reactor warning pylon left", role: "setDressing", scaleMode: "fit", targetHeight: 1.0, castShadow: true })
      .position(-halfW - 2.2, floorY, 1.9),
    model(assets.reactorWarningPylon, { name: "reactor warning pylon right", role: "setDressing", scaleMode: "fit", targetHeight: 1.0, castShadow: true })
      .position(halfW + 1.75, floorY, 1.9),
    // Pylon beacons and vent strips: emissive procedural parts the sim drives.
    primitives.sphere({ name: "pylon beacon left", material: material.neon({ color: HEAT_ORANGE, emissive: HEAT_ORANGE, emissiveIntensity: 0.6 }), castShadow: false })
      .position(-halfW - 2.2, floorY + 1.08, 1.9)
      .scale(0.12)
      .runtime(game.runtimeNode("beacon-left", { tags: ["beacon", "sim-driven"] })),
    primitives.sphere({ name: "pylon beacon right", material: material.neon({ color: HEAT_ORANGE, emissive: HEAT_ORANGE, emissiveIntensity: 0.6 }), castShadow: false })
      .position(halfW + 1.75, floorY + 1.08, 1.9)
      .scale(0.12)
      .runtime(game.runtimeNode("beacon-right", { tags: ["beacon", "sim-driven"] })),
    ...ventNodes(),
    // Deck under the cabinet so the assembly is grounded.
    primitives.box({ name: "reactor deck", material: material.pbr({ color: "#10131c", roughness: 0.35, metalness: 0.6 }), castShadow: false, receiveShadow: true })
      .position(0, floorY - 0.05, 0.2)
      .scale([9.5, 0.1, 4.2])
  ];
}

/** Five vent slats per side, between the well rails and the housings. */
export function ventNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  const halfW = subjectWidth / 2;
  for (const side of [-1, 1] as const) {
    nodes.push(
      primitives.box({ name: `discharge vents ${side < 0 ? "left" : "right"}`, material: ventMaterial(0, false), castShadow: false })
        .position(side * (halfW + 0.12), boardCenterY, 0.02)
        .scale([0.07, wellHeight * 0.96, 0.05])
        .runtime(game.runtimeNode(`vent-${side < 0 ? "left" : "right"}`, { tags: ["vent", "sim-driven"] }))
    );
  }
  return nodes;
}

export function ventMaterial(glow: number, quad: boolean, shimmer = 0) {
  const color = quad ? QUAD_GOLD : ION;
  return material.neon({ color, emissive: color, emissiveIntensity: 0.35 + glow * 3.2 + shimmer });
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

export function boardFrameNodes(): AuraNodeInput[] {
  const rail = material.pbr({ color: "#1a2033", roughness: 0.28, metalness: 0.7, emissive: ION, emissiveIntensity: 0.25, practical: true });
  const railDepth = 0.2;
  const halfRail = railSize / 2;
  return [
    primitives.box({ name: "well backplate", material: material.pbr({ color: OBSIDIAN, roughness: 0.2, metalness: 0.5 }), castShadow: false, receiveShadow: true })
      .position(0, boardCenterY, -0.16)
      .scale([subjectWidth, subjectHeight, 0.06]),
    primitives.box({ name: "well rail left", material: rail, castShadow: false }).position(boardOrigin.x - halfRail, boardCenterY, 0).scale([railSize, subjectHeight, railDepth]),
    primitives.box({ name: "well rail right", material: rail, castShadow: false }).position(-boardOrigin.x + halfRail, boardCenterY, 0).scale([railSize, subjectHeight, railDepth]),
    primitives.box({ name: "well rail floor", material: rail, castShadow: false }).position(0, boardOrigin.y - halfRail, 0).scale([subjectWidth, railSize, railDepth]),
    primitives.box({ name: "well rail lintel", material: rail, castShadow: false }).position(0, boardTop + halfRail, 0).scale([subjectWidth, railSize, railDepth]),
    // Faint column guides so the open discharge column reads.
    instances.box({
      name: "well column guides",
      material: material.neon({ color: "#1b2a44", emissive: "#2a4f7a", emissiveIntensity: 0.2 }),
      castShadow: false,
      transforms: Array.from({ length: BOARD_WIDTH - 1 }, (_, i) => ({
        position: [boardOrigin.x + (i + 1) * cellSize, boardCenterY, -0.125] as [number, number, number],
        scale: [0.008, wellHeight, 0.01] as [number, number, number]
      }))
    })
  ];
}

// Settled cells: a dark bevel body plus a saturated emissive core, two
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
      core.push({ position: [px, py, CELL_BODY * 0.42], scale: [CELL_CORE, CELL_CORE, 0.04] });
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

export function settledNodes(board: Board): AuraNodeInput[] {
  const { body, core, colors } = settledTransforms(board);
  return [
    instances.box({
      name: "settled cell bodies",
      material: material.pbr({ color: "#ffffff", roughness: 0.3, metalness: 0.35 }),
      transforms: body,
      colors: colors.map(shade),
      castShadow: true,
      receiveShadow: true
    }).runtime(game.runtimeNode("settled-bodies", { tags: ["settled", "runtime"] })),
    instances.box({
      name: "settled cell cores",
      material: material.neon({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.9 }),
      transforms: core,
      colors,
      instanceColorTarget: "both",
      castShadow: false
    }).runtime(game.runtimeNode("settled-cores", { tags: ["settled", "runtime"] }))
  ];
}

/** Darkened body tint of a piece colour (value separation between body and core). */
export function shade(color: AuraColor): AuraColor {
  const hex = String(color).replace("#", "");
  const ch = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.38).toString(16).padStart(2, "0");
  return `#${ch(0)}${ch(2)}${ch(4)}`;
}

export function activeNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  for (let index = 0; index < 4; index += 1) {
    nodes.push(
      primitives.box({ name: `active cell body ${index}`, material: material.pbr({ color: "#3a3226", roughness: 0.25, metalness: 0.4 }), castShadow: true })
        .position(0, -50, 0.12)
        .scale(CELL_BODY)
        .runtime(game.runtimeNode(`active-body-${index}`, { tags: ["active-cell", "runtime"] })),
      primitives.box({ name: `active cell core ${index}`, material: material.neon({ color: WARM_WHITE, emissive: WARM_WHITE, emissiveIntensity: 1.4 }), castShadow: false })
        .position(0, -50, 0.12)
        .scale([CELL_CORE, CELL_CORE, 0.04])
        .runtime(game.runtimeNode(`active-core-${index}`, { tags: ["active-cell", "runtime"] })),
      primitives.box({ name: `ghost cell ${index}`, material: material.neon({ color: ION, emissive: ION, emissiveIntensity: 0.35, opacity: 0.3 }), castShadow: false })
        .position(0, -50, 0.02)
        .scale([CELL_BODY, CELL_BODY, 0.02])
        .runtime(game.runtimeNode(`ghost-${index}`, { tags: ["ghost", "runtime"] }))
    );
  }
  return nodes;
}

export function flashNodes(): AuraNodeInput[] {
  return Array.from({ length: 4 }, (_, index) =>
    primitives.box({ name: `discharge bar ${index}`, material: material.neon({ color: ION, emissive: ION, emissiveIntensity: 2.6 }), castShadow: false })
      .position(0, -50, 0.18)
      .scale([subjectWidth + 0.5, cellSize * 0.82, 0.08])
      .runtime(game.runtimeNode(`flash-row-${index}`, { tags: ["flash", "runtime"] }))
  );
}

export function holdNodes(): AuraNodeInput[] {
  return [
    primitives.box({ name: "hold bay", material: material.pbr({ color: "#141a28", roughness: 0.3, metalness: 0.6, emissive: ION, emissiveIntensity: 0.12, practical: true }), castShadow: false })
      .position(boardOrigin.x - 0.95, boardTop - 0.45, 0.3)
      .scale([0.62, 0.62, 0.08]),
    ...Array.from({ length: 4 }, (_, index) =>
      primitives.box({ name: `hold cell ${index}`, material: material.neon({ color: ION, emissive: ION, emissiveIntensity: 0.9 }), castShadow: false })
        .position(0, -50, 0.36)
        .scale(0.1)
        .runtime(game.runtimeNode(`hold-cell-${index}`, { tags: ["hold", "runtime"] }))
    )
  ];
}

export function buildScene(board: Board) {
  return scene()
    .add(looks.preset(LOOK_ID, {
      exposureEv: 0.15,
      grade: { contrast: 1.18, saturation: 1.25, temperature: -0.05 },
      post: { bloom: { intensity: 0.55, threshold: 0.78, knee: 0.3 } },
      key: { intensity: 1.6, shadow: { softness: 4, fit: { center: [0, boardCenterY, 0], extent: [5.5, 4.2], depth: 12 } } },
      rim: { color: ION, intensity: 1.1, azimuthDeg: 160 }
    }))
    .add(lights.point({ name: "core vessel practical", color: ION, intensity: CORE_LIGHT_BASE, position: [...CORE_LIGHT_CENTRE] }).runtime(game.runtimeNode("core-light", { tags: ["core", "sim-driven"] })))
    .addMany([...cabinetNodes(), ...boardFrameNodes(), ...settledNodes(board), ...activeNodes(), ...flashNodes(), ...holdNodes()])
    .camera(camera.orthographic({ position: [2.6, boardCenterY + 1.55, 9.2], target: [0, boardCenterY - 0.1, 0], orthographicSize: ORTHOGRAPHIC_SIZE }));
}

export function cellPosition(x: number, y: number): [number, number] {
  return [boardOrigin.x + (x + 0.5) * cellSize, boardOrigin.y + (VISIBLE_ROWS - (y - HIDDEN_ROWS) - 0.5) * cellSize];
}

