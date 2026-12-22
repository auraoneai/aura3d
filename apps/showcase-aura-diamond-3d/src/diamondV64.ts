/**
 * Aura Diamond 3D — Aura3D 6.4.1 Ballpark Turf, VSM, Outfield Typography,
 * Crack-of-the-Bat Spatial Acoustics & Anti-Repeating Brick/Stonework Pack.
 *
 * Wires genuine Aura3D 6.4.1 subsystems:
 * - `world.grass` (lush outfield & warning-track grass tufts outside the dirt infield diamond)
 * - `shadows.vsm` (open-air ballpark sunlight Virtual Shadow Map + live camera snapping)
 * - `text.gpu` (Slug layout + `reshape()` driving a forward-facing shared-atlas SDF `text3D` scoreboard header)
 * - `audio.acoustics` (open ballpark crack-of-the-bat spatial acoustics, direct path & retarded-time Doppler)
 * - `material.hexTile` (anti-repeating brick backstop & dugout stonework masonry)
 */
import {
  audio,
  game,
  material,
  primitives,
  shadows,
  text,
  text3D,
  world,
  type AuraRuntimeNodeHandle,
  type AuraVec3
} from "@aura3d/engine";
import { PARK_LOOKS } from "../art/look";
import { DUGOUT_SPOTS, scoreboardPlacement, type ParkId, type ParkSpec } from "./rules";

/* ========================================================================== */
/* 1. Scene Nodes: `world.grass`, `shadows.vsm`, `text.gpu`, `material.hexTile` */
/* ========================================================================== */

export const DIAMOND_GPU_BOARD_ID = "diamond-v64-scoreboard-text";

type VsmBuilder = ReturnType<typeof shadows.vsm>;
type VsmController = ReturnType<VsmBuilder["createController"]>;
type GpuTextBuilder = ReturnType<typeof text.gpu>;

let activeDiamondVsm: {
  readonly builder: VsmBuilder;
  readonly controller: VsmController;
  readonly sunDirection: readonly [number, number, number];
} | null = null;

let activeDiamondGpuBoard: GpuTextBuilder | null = null;

const PARK_BRICK_COLORS: Readonly<Record<ParkId, string>> = {
  sandlot: "#8a4b38",
  skyline: "#545864",
  canyon: "#9b5c3e",
  ivy: "#8f3f30",
  dome: "#4d5662",
  lunar: "#5d6270"
};

/** Close to the mown turf under it: sunlit blades catch far more light than the ground, so a pale tip reads as white specks. */
const PARK_GRASS_TIP: Readonly<Record<ParkId, string>> = {
  sandlot: "#1f5a14",
  skyline: "#1c4a1c",
  canyon: "#4a5a20",
  ivy: "#1c5216",
  dome: "#1c4c28",
  lunar: "#4a4f5c"
};

export function buildDiamondV64SceneNodes(
  park: ParkSpec,
  options: { readonly lowTier: boolean; readonly reducedMotion: boolean }
): any[] {
  const lookRow = PARK_LOOKS[park.id];
  const elRad = (lookRow.sun.elevationDeg * Math.PI) / 180;
  const azRad = (lookRow.sun.azimuthDeg * Math.PI) / 180;
  const sunDirection: readonly [number, number, number] = [
    Math.cos(elRad) * Math.sin(azRad),
    Math.max(0.22, Math.sin(elRad)),
    Math.cos(elRad) * Math.cos(azRad)
  ];

  // 1. Open-air ballpark directional Virtual Shadow Maps (`shadows.vsm`)
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: `diamond-${park.id}-vsm`,
    sunDirection: [sunDirection[0], sunDirection[1], sunDirection[2]],
    intensity: options.lowTier ? 0.28 : 0.4,
    poolProfile: options.lowTier ? "mobile" : "desktop"
  });
  activeDiamondVsm = {
    builder: vsm,
    controller: vsm.createController(),
    sunDirection
  };

  // 2. Outfield warning-track & lush grass tufts outside the dirt infield diamond (`world.grass`)
  const outfieldGrass = world.grass({
    id: `diamond-${park.id}-outfield-grass`,
    name: `diamond-${park.id}-outfield-grass`,
    heightAt: () => 0,
    bounds: {
      min: [-52, -Math.min(78, park.fenceCenter - 3.5)],
      max: [52, -16]
    },
    resolution: options.lowTier || options.reducedMotion ? 33 : 49,
    density: park.id === "lunar"
      ? { low: 1, medium: 2, high: 4, ultra: 6 }
      : { low: 4, medium: 12, high: 20, ultra: 28 },
    radius: { low: 24, medium: 42, high: 62, ultra: 84 },
    bladeHeight: park.id === "lunar" ? [0.03, 0.07] : [0.04, 0.1],
    bladeWidth: 0.032,
    colorFromTerrain: false,
    tipColor: PARK_GRASS_TIP[park.id] ?? "#68b044",
    exclude: [
      // Exclude the dirt infield diamond & pitcher's mound cleanly
      { kind: "circle", center: [0, -12.73], radius: 20.5 },
      { kind: "circle", center: [0, 0.4], radius: 8.5 }
    ]
  });

  // 3. Forward-facing (+Z toward home plate & broadcast camera) outfield scoreboard typography (`text.gpu` + SDF `text3D`)
  const sb = scoreboardPlacement(park);
  const boardTextPos: AuraVec3 = [sb.screen[0], sb.screen[1] + 2.35, sb.screen[2] + 0.42];
  const initialBoardLine = `${park.name.toUpperCase()}  0-0  T1`;
  const gpuBoard = text.gpu({
    content: initialBoardLine,
    backend: "slug",
    size: 1.05,
    color: "#ffe27a",
    outlineColor: "#0a121a",
    align: "center",
    tabular: true,
    position: boardTextPos
  });
  activeDiamondGpuBoard = gpuBoard;

  const boardHeaderNode = text3D(gpuBoard.layout.content, {
    name: DIAMOND_GPU_BOARD_ID,
    backend: "sdf",
    sdfGlyphAtlas: "shared",
    sdfOcclusion: "show",
    size: 0.92,
    depth: 0.03,
    material: material.emissive({
      name: "diamond-v64-board-text-mat",
      color: "#ffe27a",
      emissive: "#ffe27a",
      emissiveIntensity: 1.15,
      practical: true
    }),
    castShadow: false
  })
    .position(boardTextPos[0], boardTextPos[1], boardTextPos[2])
    .runtime(game.runtimeNode(DIAMOND_GPU_BOARD_ID, { tags: ["scoreboard", "text3d", "v64"] }));

  // 4. Anti-repeating brick backstop & dugout stonework (`material.hexTile`)
  const brickHex = PARK_BRICK_COLORS[park.id] ?? "#8a4b38";
  const backstopBrickMat = material.hexTile(
    material.pbr({ color: brickHex, roughness: 0.82, metallic: 0.04 }),
    {
      scale: 4.5,
      blend: 0.28,
      rotation: true,
      histogramPreserve: true,
      seed: 6451,
      baseColor: brickHex,
      roughness: 0.82,
      metallic: 0.04
    }
  );
  const stoneCapMat = material.pbr({ color: "#b6ad9e", roughness: 0.72, metallic: 0.04 });

  // Low classic curved brick backstop wall behind home plate (z = 14.4, y = 0..1.32 — clear of batting cam at y = 6.4, z = 11.6)
  const backstopNodes: any[] = [
    primitives.box({ name: "diamond-v64-backstop-center", material: backstopBrickMat, castShadow: true, receiveShadow: true })
      .position(0, 0.64, 14.4)
      .scale([13.2, 1.28, 0.55]),
    primitives.box({ name: "diamond-v64-backstop-cap-c", material: stoneCapMat, castShadow: false, receiveShadow: true })
      .position(0, 1.32, 14.4)
      .scale([13.4, 0.1, 0.68]),
    primitives.box({ name: "diamond-v64-backstop-wing-l", material: backstopBrickMat, castShadow: true, receiveShadow: true })
      .position(-10.8, 0.64, 11.6)
      .rotate(0, 0.44, 0)
      .scale([9.4, 1.28, 0.55]),
    primitives.box({ name: "diamond-v64-backstop-wing-r", material: backstopBrickMat, castShadow: true, receiveShadow: true })
      .position(10.8, 0.64, 11.6)
      .rotate(0, -0.44, 0)
      .scale([9.4, 1.28, 0.55])
  ];

  // Anti-repeating brick/stonework retaining walls along the front of both 1B & 3B dugouts
  for (let i = 0; i < DUGOUT_SPOTS.length; i += 1) {
    const [dx, dz] = DUGOUT_SPOTS[i]!;
    const inwardSign = dx < 0 ? 1 : -1;
    backstopNodes.push(
      primitives.box({ name: `diamond-v64-dugout-masonry-${i}`, material: backstopBrickMat, castShadow: true, receiveShadow: true })
        .position(dx + inwardSign * 2.1, 0.52, dz)
        .scale([0.42, 1.04, 11.4]),
      primitives.box({ name: `diamond-v64-dugout-cap-${i}`, material: stoneCapMat, castShadow: false, receiveShadow: true })
        .position(dx + inwardSign * 2.1, 1.08, dz)
        .scale([0.52, 0.09, 11.55])
    );
  }

  return [vsm, outfieldGrass, boardHeaderNode, ...backstopNodes];
}

export function snapDiamondVsm(cameraPosition: AuraVec3): void {
  if (!activeDiamondVsm) return;
  activeDiamondVsm.builder.snapOrigin(cameraPosition, 0);
  activeDiamondVsm.controller.update({
    cameraPosition: [cameraPosition[0], cameraPosition[1], cameraPosition[2]],
    sunDirection: [
      activeDiamondVsm.sunDirection[0],
      activeDiamondVsm.sunDirection[1],
      activeDiamondVsm.sunDirection[2]
    ]
  });
}

/* ========================================================================== */
/* 2. Open-Air Ballpark Crack-of-the-Bat Spatial Acoustics (`audio.acoustics`) */
/* ========================================================================== */

export interface DiamondAcousticsSnapshot {
  readonly rt60Seconds: number;
  readonly occlusionGain: number;
  readonly cutoffHz: number;
  readonly dopplerPitchRatio: number;
  readonly propagationDelayMs: number;
  readonly earlyReflectionCount: number;
}

export class DiamondV64Runtime {
  private readonly acoustics: ReturnType<typeof audio.acoustics>;
  private readonly ballparkRt60Seconds: number;
  private boardHandle: AuraRuntimeNodeHandle | undefined;
  private lastBoardText = "";
  private lastBoardWidth = 0;
  private lastAcoustics: DiamondAcousticsSnapshot;

  constructor(park: ParkSpec) {
    this.acoustics = audio.acoustics({
      backend: "cpu",
      rayCount: 32,
      maxBounces: 3,
      walls: [
        { id: "backstop-brick", center: [0, 1.8, 14.4], normal: [0, 0, -1], widthMeters: 26, heightMeters: 4.5, material: "brick" },
        { id: "outfield-wall", center: [0, park.wallH * 0.5, -park.fenceCenter], normal: [0, 0, 1], widthMeters: 74, heightMeters: Math.max(3, park.wallH), material: "concrete" },
        { id: "left-grandstand", center: [-36, 7.5, -24], normal: [0.82, 0, 0.57], widthMeters: 52, heightMeters: 15, material: "concrete" },
        { id: "right-grandstand", center: [36, 7.5, -24], normal: [-0.82, 0, 0.57], widthMeters: 52, heightMeters: 15, material: "concrete" },
        { id: "centerfield-scoreboard", center: [0, park.wallH + 7.4, -park.fenceCenter - 8], normal: [0, 0, 1], widthMeters: 16, heightMeters: 8, material: "metal" }
      ]
    });

    const eyring = this.acoustics.computeEyringRt60({
      volumeM3: park.id === "dome" ? 140_000 : 280_000,
      surfaces: [
        { areaM2: park.id === "dome" ? 9500 : 22000, material: park.id === "dome" ? "metal" : "openAir" },
        { areaM2: 4800, material: "concrete" },
        { areaM2: 1400, material: "brick" }
      ]
    });
    this.ballparkRt60Seconds = eyring.rt60MidSeconds;
    this.lastAcoustics = {
      rt60Seconds: this.ballparkRt60Seconds,
      occlusionGain: 1,
      cutoffHz: 16000,
      dopplerPitchRatio: 1,
      propagationDelayMs: 0,
      earlyReflectionCount: 0
    };
  }

  bindHandles(app: { nodes: { get(id: string): AuraRuntimeNodeHandle | undefined } }): void {
    this.boardHandle = app.nodes.get(DIAMOND_GPU_BOARD_ID);
    this.lastBoardText = "";
  }

  updateOutfieldBoard(
    awayAbbr: string,
    homeAbbr: string,
    awayRuns: number,
    homeRuns: number,
    inning: number,
    half: "top" | "bottom",
    balls: number,
    strikes: number
  ): void {
    const halfTag = half === "top" ? "T" : "B";
    const next = `${awayAbbr} ${awayRuns}-${homeRuns} ${homeAbbr}  ${halfTag}${inning}  ${balls}-${strikes}`;
    if (next === this.lastBoardText) return;
    this.lastBoardText = next;
    if (activeDiamondGpuBoard) {
      const reshaped = activeDiamondGpuBoard.reshape(next);
      this.lastBoardWidth = reshaped.width;
    }
    try {
      this.boardHandle?.setText?.(next);
    } catch {
      /* fallback on stub scene */
    }
  }

  sampleCrackAndFlight(
    sourcePos: readonly [number, number, number],
    sourceVel: readonly [number, number, number],
    listenerPos: readonly [number, number, number],
    nowSeconds: number,
    triggerCrackImpulse = false
  ): DiamondAcousticsSnapshot {
    const direct = this.acoustics.traceDirectPath(sourcePos, listenerPos);
    const doppler = this.acoustics.evaluateDoppler({
      sourcePosition: sourcePos,
      sourceVelocity: sourceVel,
      listenerPosition: listenerPos,
      listenerVelocity: [0, 0, 0],
      nowSeconds
    });
    let earlyCount = this.lastAcoustics.earlyReflectionCount;
    if (triggerCrackImpulse) {
      const ir = this.acoustics.traceImpulseResponse(sourcePos, listenerPos, { rayCount: 24, maxBounces: 2 });
      earlyCount = ir.earlyReflections.length;
    }
    this.lastAcoustics = {
      rt60Seconds: this.ballparkRt60Seconds,
      occlusionGain: Math.max(0.28, Math.min(1, direct.combinedBands[1])),
      cutoffHz: direct.cutoffHz,
      dopplerPitchRatio: Number(doppler.pitchRatio.toFixed(4)),
      propagationDelayMs: Number((doppler.propagationDelaySeconds * 1000).toFixed(2)),
      earlyReflectionCount: earlyCount
    };
    return this.lastAcoustics;
  }

  telemetry() {
    return {
      acoustics: this.lastAcoustics,
      outfieldBoard: {
        text: this.lastBoardText || (activeDiamondGpuBoard?.layout.content ?? ""),
        layoutWidth: Number(this.lastBoardWidth.toFixed(3))
      }
    };
  }
}
