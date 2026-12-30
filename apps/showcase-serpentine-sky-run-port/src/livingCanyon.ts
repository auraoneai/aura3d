/**
 * Aura3D 6.4.2 Living Canyon layer for Serpentine Sky Run (`apps/showcase-serpentine-sky-run-port`):
 *  - `world.flock`: 20 circling canyon eagles soaring over the serpentine sky road
 *  - `world.leaves`: 52 wind-swept mountain blossoms drifting across the elevated viaduct
 *  - `effects.shockwave`: refractive expanding shockwave ring on boost / surge / torii-ring triggers
 *  - `sky.stylised`: crisp balanced mid-morning painted cumulus sky dome (zero orange sunlight washout)
 *  - `material.iceCrystal`: crystalline sky-gate obelisk pillars flanking the torii boost gates
 *  - `material.soapBubble`: iridescent floating wind-ring accent orbs around each sky gate
 *  - `shadows.vsm`: 6-level Virtual Shadow Map directional pass & Float64 clipmap origin snapping
 *  - `audio.soundscape`: spatial high-altitude wind & lydian harmonic skyway soundscape
 */
import {
  audio,
  effects,
  game,
  geometry,
  instances,
  material,
  primitives,
  shadows,
  sky,
  world,
  type AuraApp,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec,
  type AuraVec3
} from "@aura3d/engine";
import { buildRoadSamples, frameAt, onRoad, type RoadSample } from "../../../examples/saiyan-snake-way-port/road";
import { PORTRAIT_ASPECT, createThinning, gateStands, keepAmount } from "../../../examples/saiyan-snake-way-port/art/flashSafety";
import { ROAD_LENGTH, ROLL_SECTIONS, type RunState } from "../../../examples/saiyan-snake-way-port/sim";
import { mountVsm } from "../../../examples/shared/vsm-node";

const EAGLES_ID = "serpent-v64-canyon-eagles";
const BLOSSOMS_ID = "serpent-v64-mountain-blossoms";
const SHOCKWAVE_ID = "serpent-v64-boost-shockwave";
const STYLISED_SKY_ID = "serpent-v64-stylised-sky";

const EAGLE_COUNT = 20;
const BLOSSOM_COUNT = 52;
const GATE_RING_STEP_M = 54; // matches GATE_EVERY (3) * VERGE_SPACING (18)
const GATE_CRYSTAL_PAIRS = 4; // 8 crystalline sky-gate pillars leapfrogging ahead along torii gates
const WIND_BUBBLE_COUNT = 8;

const EAGLE_PALETTE: readonly AuraColor[] = [
  "#5a3e28",
  "#473020",
  "#735034",
  "#3d291c",
  "#8a6846",
  "#efe3cc"
];

const BLOSSOM_PALETTE: readonly AuraColor[] = [
  "#ffbdd0",
  "#ffd8e4",
  "#ff98b6",
  "#fff1f5",
  "#f4a296"
];

let cachedBlossomGeo: AuraCustomGeometrySpec | null = null;
function blossomPetalGeometry(): AuraCustomGeometrySpec {
  if (cachedBlossomGeo) return cachedBlossomGeo;
  cachedBlossomGeo = geometry.define({
    positions: new Float32Array([
      0.0, 0.0, -0.44,
      0.34, 0.06, -0.04,
      0.2, 0.04, 0.42,
      -0.2, 0.04, 0.42,
      -0.34, 0.06, -0.04
    ]),
    normals: new Float32Array([
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0
    ]),
    uvs: new Float32Array([0.5, 0, 1, 0.42, 0.78, 1, 0.22, 1, 0, 0.42]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3, 0, 3, 4])
  });
  return cachedBlossomGeo;
}

/** Faceted hexagonal crystalline sky-gate obelisk grounded cleanly at y = 0. */
function buildCrystalPillarGeometry(): AuraCustomGeometrySpec {
  const sides = 6;
  const baseR = 0.62;
  const waistR = 0.46;
  const shaftH = 4.2;
  const tipH = 5.4;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const nz = Math.sin(am);
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);

    // Shaft quad
    const b = pos.length / 3;
    pos.push(
      c0 * baseR, 0, s0 * baseR,
      c1 * baseR, 0, s1 * baseR,
      c1 * waistR, shaftH, s1 * waistR,
      c0 * waistR, shaftH, s0 * waistR
    );
    for (let k = 0; k < 4; k++) norm.push(nx, 0.08, nz);
    uv.push(i / sides, 0, (i + 1) / sides, 0, (i + 1) / sides, 0.78, i / sides, 0.78);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);

    // Faceted crystal apex triangle
    const tb = pos.length / 3;
    pos.push(
      c0 * waistR, shaftH, s0 * waistR,
      c1 * waistR, shaftH, s1 * waistR,
      0, tipH, 0
    );
    for (let k = 0; k < 3; k++) norm.push(nx * 0.76, 0.65, nz * 0.76);
    uv.push(i / sides, 0.78, (i + 1) / sides, 0.78, (i + 0.5) / sides, 1);
    idx.push(tb, tb + 1, tb + 2);
  }

  return geometry.define({
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx)
  });
}

export interface SerpentLivingCanyon {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  bind(app: AuraApp): void;
  unbind(): void;
  reset(): void;
  triggerShockwave(origin: AuraVec3): void;
  runnerWorldPos(state: Pick<RunState, "s" | "laneX" | "y" | "puff" | "flyX" | "flyY">): AuraVec3;
  /** `aspect`: width of the frame over its height. */
  step(dt: number, state: RunState, reducedMotion: boolean, aspect: number): void;
}

export function createSerpentLivingCanyon(): SerpentLivingCanyon {
  const samples: readonly RoadSample[] = buildRoadSamples();
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

  const runnerWorldPos = (state: Pick<RunState, "s" | "laneX" | "y" | "puff" | "flyX" | "flyY">): AuraVec3 => {
    const clampedS = Math.min(Math.max(state.s, -46), ROAD_LENGTH);
    const frame = frameAt(samples, clampedS);
    const lateral = state.puff > 0 ? state.flyX : state.laneX;
    const lift = (state.puff > 0 ? state.flyY : state.y) + 1.15;
    const p = onRoad(frame, lateral, lift);
    return [p[0], p[1], p[2]];
  };

  // 1. sky.stylised — crisp balanced mid-morning painted cumulus sky dome (NO orange sunlight washout)
  nodes.push(
    sky
      .stylised({
        name: STYLISED_SKY_ID,
        hour: 11.2,
        weather: "fair",
        coverage: 0.36,
        paint: 0.24,
        windSpeed: 14,
        cloudScale: 1.05,
        detailScale: 1.0,
        elMax: 58,
        azBase: -2.15
      })
      .scale(2400)
      .runtime(game.runtimeNode(STYLISED_SKY_ID))
  );

  // 2. world.flock — 20 circling canyon eagles soaring around the serpentine sky road
  const flock = world.flock({
    preset: "birds",
    count: EAGLE_COUNT,
    bounds: { min: [-44, 10, -48], max: [44, 34, 48] },
    wingFlapSpeed: 3.4,
    maxSpeed: 14.5,
    minSpeed: 8.2,
    neighborRadius: 11.5,
    separationRadius: 3.4,
    seed: 64151
  });
  for (let i = 0; i < 40; i++) flock.step(0.05);

  const eagleColors: AuraColor[] = Array.from(
    { length: EAGLE_COUNT },
    (_, i) => EAGLE_PALETTE[i % EAGLE_PALETTE.length]!
  );
  const eagleTransforms: AuraTransformSpec[] = new Array<AuraTransformSpec>(EAGLE_COUNT);

  const fillEagleTransforms = (): void => {
    const sys = flock.system;
    for (let i = 0; i < EAGLE_COUNT; i++) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const flap = Math.sin(sys.wingPhases[i]!);
      eagleTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.42, Math.atan2(vx, vz), flap * 0.22],
        scale: [1.42, 1.3 + flap * 0.24, 1.42]
      };
    }
  };
  fillEagleTransforms();

  const eagleMesh = flock.handle.mesh;
  nodes.push(
    instances
      .custom(
        geometry.define({
          positions: eagleMesh.positions,
          normals: eagleMesh.normals,
          uvs: eagleMesh.uvs,
          indices: eagleMesh.indices
        }),
        {
          name: EAGLES_ID,
          transforms: eagleTransforms,
          colors: eagleColors,
          material: material.pbr({
            color: "#ffffff",
            roughness: 0.7,
            metalness: 0.04,
            doubleSided: true
          }),
          castShadow: false,
          receiveShadow: false
        }
      )
      .runtime(game.runtimeNode(EAGLES_ID))
  );

  // 3. world.leaves — 52 wind-swept mountain blossoms drifting across the road
  const leaves = world.leaves({
    preset: "sakura",
    count: BLOSSOM_COUNT,
    windTurbulence: 1.35,
    swirlRadius: 22,
    height: 11.5,
    windDirection: [0.85, -0.1, 0.52],
    seed: 64173
  });
  for (let i = 0; i < 24; i++) leaves.step(0.05);

  const blossomField = leaves.field;
  const blossomColors: AuraColor[] = Array.from(
    { length: BLOSSOM_COUNT },
    (_, i) => BLOSSOM_PALETTE[blossomField.paletteIndices[i]! % BLOSSOM_PALETTE.length]!
  );
  const blossomTransforms: AuraTransformSpec[] = new Array<AuraTransformSpec>(BLOSSOM_COUNT);

  const fillBlossomTransforms = (): void => {
    const f = leaves.field;
    for (let i = 0; i < BLOSSOM_COUNT; i++) {
      const i3 = i * 3;
      const sz = f.sizes[i]! * 1.55;
      blossomTransforms[i] = {
        position: [f.positions[i3]!, f.positions[i3 + 1]!, f.positions[i3 + 2]!],
        rotation: [f.rotations[i3]!, f.rotations[i3 + 1]!, f.rotations[i3 + 2]!],
        scale: [sz, sz, sz]
      };
    }
  };
  fillBlossomTransforms();

  nodes.push(
    instances
      .custom(blossomPetalGeometry(), {
        name: BLOSSOMS_ID,
        transforms: blossomTransforms,
        colors: blossomColors,
        material: material.pbr({
          color: "#ffffff",
          roughness: 0.62,
          emissive: "#ffb8cc",
          emissiveIntensity: 0.14,
          doubleSided: true
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(BLOSSOMS_ID))
  );

  // 4. material.iceCrystal — crystalline sky-gate pillars flanking the boost gates cleanly on the road verges
  const crystalGeo = buildCrystalPillarGeometry();
  const iceCrystalMat = material.iceCrystal({
    crackDepth: 0.42,
    frostAmount: 0.34,
    subsurfaceColor: "#86e4ff",
    bubbles: 0.38,
    ior: 1.31
  });
  const crystalIds: string[] = [];
  for (let p = 0; p < GATE_CRYSTAL_PAIRS; p++) {
    const gateS = (p + 1) * GATE_RING_STEP_M;
    const f = frameAt(samples, gateS);
    for (const side of [-1, 1] as const) {
      const id = `serpent-v64-ice-pillar-${p}-${side < 0 ? "l" : "r"}`;
      crystalIds.push(id);
      const pt = onRoad(f, side * 5.35, -0.05);
      nodes.push(
        geometry
          .custom(crystalGeo, {
            name: id,
            material: iceCrystalMat,
            castShadow: false,
            receiveShadow: true
          })
          .position(pt[0], pt[1], pt[2])
          .runtime(game.runtimeNode(id))
      );
    }
  }

  // 5. material.soapBubble — iridescent floating wind-ring accent orbs circling near the sky gates
  const windBubbleMat = material.soapBubble({
    filmThicknessNm: [290, 700],
    swirlSpeed: 1.3,
    filmIor: 1.33,
    baseOpacity: 0.35
  });
  const bubbleIds: string[] = [];
  for (let i = 0; i < WIND_BUBBLE_COUNT; i++) {
    const id = `serpent-v64-wind-bubble-${i}`;
    bubbleIds.push(id);
    const gateIdx = Math.floor(i / 2) + 1;
    const side = i % 2 === 0 ? -1 : 1;
    const f = frameAt(samples, gateIdx * GATE_RING_STEP_M);
    const pt = onRoad(f, side * 4.85, 4.4);
    nodes.push(
      primitives
        .sphere({
          name: id,
          size: 1.35,
          params: { widthSegments: 18, heightSegments: 12 },
          material: windBubbleMat,
          castShadow: false,
          receiveShadow: false
        })
        .position(pt[0], pt[1], pt[2])
        .runtime(game.runtimeNode(id))
    );
  }

  // 6. effects.shockwave — refractive expanding shockwave ring on boost / surge / ring triggers
  const shockwave = effects.shockwave({
    name: SHOCKWAVE_ID,
    origin: [0, 1.5, 0],
    // It travels with the runner and ends short of the chase camera (4.2 m behind at the nearest): left behind at the gate, or
    // any wider, it swept a bright veil over the whole view at every gate.
    maxRadius: 3.8,
    distortion: 0.32,
    duration: 0.56,
    ringWidth: 0.16,
    chromaticSplit: 0.2,
    tint: "#7fe0c4"
  });
  shockwave.update(1.0);
  nodes.push(shockwave.runtime(game.runtimeNode(SHOCKWAVE_ID)));

  // 7. shadows.vsm — 6-level Virtual Shadow Map directional shadow pass
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "serpent-v64-vsm",
    sunDirection: [-0.28, 0.78, -0.56],
    intensity: 0.54,
    poolProfile: "desktop",
    levels: 6
  });

  // 8. audio.soundscape — spatial high-altitude wind & lydian harmonic ambience (wakes on first user gesture)
  const canyonSoundscape = audio.soundscape({
    masterGain: 0.22,
    limiterDb: -16,
    spatialAmbience: true,
    generativeScale: "lydian",
    reverbWet: 0.38,
    reverbDecaySeconds: 2.2,
    rootMidi: 57,
    seed: 6417
  });
  for (const ev of canyonSoundscape.generateChordProgression(24, 66, 6417)) {
    canyonSoundscape.scheduleEvent(ev);
  }

  let eaglesHandle: AuraRuntimeNodeHandle | undefined;
  let blossomsHandle: AuraRuntimeNodeHandle | undefined;
  let shockwaveHandle: AuraRuntimeNodeHandle | undefined;
  let stylisedSkyHandle: AuraRuntimeNodeHandle | undefined;
  let crystalHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let bubbleHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let releaseVsmPass: (() => void) | undefined;
  let releaseWakeListener: (() => void) | undefined;
  let lastRingCell = 0;
  let elapsed = 0;
  // a surge thins the sky gates out (world.ts), so the crystals, bubbles and rings at the missing gates go too
  const gateThinning = createThinning(GATE_RING_STEP_M);
  const gateShown: boolean[] = new Array<boolean>(GATE_CRYSTAL_PAIRS).fill(true);

  return {
    nodes,
    bind(app: AuraApp): void {
      eaglesHandle = app.nodes.get(EAGLES_ID);
      blossomsHandle = app.nodes.get(BLOSSOMS_ID);
      shockwaveHandle = app.nodes.get(SHOCKWAVE_ID);
      stylisedSkyHandle = app.nodes.get(STYLISED_SKY_ID);
      crystalHandles = crystalIds.map((id) => app.nodes.get(id));
      bubbleHandles = bubbleIds.map((id) => app.nodes.get(id));
      shockwaveHandle?.setVisible(false);
      // Hide legacy sky dome so `sky.stylised` drives crisp balanced painted clouds with zero z-fighting or orange washout.
      app.nodes.get("sky")?.setVisible(false);
      try {
        releaseVsmPass = mountVsm(app, vsm);
      } catch {
        releaseVsmPass = undefined;
      }
      releaseWakeListener = canyonSoundscape.attachWakeOnFirstInput();
    },
    unbind(): void {
      eaglesHandle = undefined;
      blossomsHandle = undefined;
      shockwaveHandle = undefined;
      stylisedSkyHandle = undefined;
      crystalHandles = [];
      bubbleHandles = [];
      releaseVsmPass?.();
      releaseVsmPass = undefined;
      releaseWakeListener?.();
      releaseWakeListener = undefined;
    },
    reset(): void {
      lastRingCell = 0;
      shockwave.update(1.0);
      shockwaveHandle?.setVisible(false);
    },
    triggerShockwave(origin: AuraVec3): void {
      shockwave.trigger(origin);
      if (shockwaveHandle) {
        shockwaveHandle.setPosition(origin[0], origin[1], origin[2]);
        shockwaveHandle.setVisible(true);
      }
    },
    runnerWorldPos,
    step(dt: number, state: RunState, reducedMotion: boolean, aspect: number): void {
      const stands = (cell: number): boolean => gateStands(cell * GATE_RING_STEP_M, aspect < PORTRAIT_ASPECT, ROLL_SECTIONS);
      const safeDt = Math.min(0.05, Math.max(0, dt));
      const motionScale = reducedMotion ? 0.3 : 1;
      elapsed += safeDt * motionScale;

      const curF = frameAt(samples, Math.min(Math.max(state.s, -46), ROAD_LENGTH));
      if (stylisedSkyHandle) {
        stylisedSkyHandle.setPosition(curF.p[0], curF.p[1], curF.p[2]);
      }

      const gateLevel = gateThinning.step(state.speed, safeDt);

      // Detect passing a vermilion torii boost-gate ring (spaced every 54 m from s = 54)
      if (state.phase === "run" && state.s >= GATE_RING_STEP_M) {
        const ringCell = Math.floor(state.s / GATE_RING_STEP_M);
        if (ringCell > lastRingCell) {
          lastRingCell = ringCell;
          if (!reducedMotion && keepAmount(ringCell, gateLevel) > 0.5 && stands(ringCell)) {
            const origin = runnerWorldPos(state);
            shockwave.trigger(origin);
            shockwaveHandle?.setPosition(origin[0], origin[1], origin[2]);
          }
        }
      } else if (state.s < GATE_RING_STEP_M) {
        lastRingCell = 0;
      }

      // Recycle crystalline ice-crystal sky-gate pillars & floating wind-ring bubbles smoothly along torii gates
      const firstGateIdx = Math.max(1, Math.floor((state.s - 18) / GATE_RING_STEP_M) + 1);
      for (let p = 0; p < GATE_CRYSTAL_PAIRS; p++) {
        const gateS = Math.min(ROAD_LENGTH - 12, (firstGateIdx + p) * GATE_RING_STEP_M);
        const gf = frameAt(samples, gateS);
        const leftH = crystalHandles[p * 2];
        const rightH = crystalHandles[p * 2 + 1];
        const kept = keepAmount(firstGateIdx + p, gateLevel) > 0.5 && stands(firstGateIdx + p);
        if (kept !== gateShown[p]) {
          gateShown[p] = kept;
          for (const h of [leftH, rightH, bubbleHandles[p * 2], bubbleHandles[p * 2 + 1]]) h?.setVisible(kept);
        }
        if (!kept) continue;
        if (leftH) {
          const lp = onRoad(gf, -5.35, -0.05);
          leftH.setPosition(lp[0], lp[1], lp[2]);
        }
        if (rightH) {
          const rp = onRoad(gf, 5.35, -0.05);
          rightH.setPosition(rp[0], rp[1], rp[2]);
        }

        const bLeft = bubbleHandles[p * 2];
        const bRight = bubbleHandles[p * 2 + 1];
        const bobL = Math.sin(elapsed * 1.7 + p * 1.3) * (reducedMotion ? 0.12 : 0.45);
        const bobR = Math.cos(elapsed * 1.55 + p * 1.7) * (reducedMotion ? 0.12 : 0.45);
        if (bLeft) {
          const bp = onRoad(gf, -4.85 + Math.cos(elapsed + p) * 0.35, 4.6 + bobL);
          bLeft.setPosition(bp[0], bp[1], bp[2]);
        }
        if (bRight) {
          const bp = onRoad(gf, 4.85 + Math.sin(elapsed + p) * 0.35, 4.6 + bobR);
          bRight.setPosition(bp[0], bp[1], bp[2]);
        }
      }

      if (eaglesHandle) {
        if (safeDt > 0) {
          flock.step(safeDt * motionScale);
          fillEagleTransforms();
        }
        const aheadF = frameAt(samples, Math.min(Math.max(state.s + 38, 0), ROAD_LENGTH));
        eaglesHandle.setPosition(aheadF.p[0], aheadF.p[1], aheadF.p[2]);
        eaglesHandle.setInstances(eagleTransforms, eagleColors);
      }

      if (blossomsHandle) {
        if (safeDt > 0) {
          leaves.step(safeDt * motionScale);
          fillBlossomTransforms();
        }
        const nearF = frameAt(samples, Math.min(Math.max(state.s + 14, -30), ROAD_LENGTH));
        blossomsHandle.setPosition(nearF.p[0], nearF.p[1] + 0.8, nearF.p[2]);
        blossomsHandle.setInstances(blossomTransforms, blossomColors);
      }

      if (shockwaveHandle) {
        if (shockwave.shockwave.isActive()) {
          if (safeDt > 0) shockwave.update(safeDt);
          const sw = shockwave.shockwave;
          const active = sw.isActive();
          shockwaveHandle.setVisible(active);
          if (active) {
            const at = runnerWorldPos(state);
            shockwaveHandle.setPosition(at[0], at[1], at[2]);
            try {
              shockwaveHandle.setUniform?.("u_shockOrigin", [at[0], at[1], at[2]]);
              shockwaveHandle.setUniform?.("u_shockParams", [
                sw.getCurrentRadius(),
                sw.getProgress(),
                sw.getCurrentDistortion(),
                sw.ringWidth
              ]);
            } catch { /* mock handle */ }
          }
        } else {
          shockwaveHandle.setVisible(false);
        }
      }

      // Snap VSM L0 clipmap origin & update skyway spatial wind listener
      const rPos = runnerWorldPos(state);
      vsm.snapOrigin(rPos, 0);
      canyonSoundscape.setListener(rPos, [curF.F[0], curF.F[1], curF.F[2]], [curF.U[0], curF.U[1], curF.U[2]]);
    }
  };
}
