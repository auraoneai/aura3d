/**
 * Aura Diamond 3D — Aura3D 6.4.0 Living Worlds & Ballpark Signage integration:
 *   - `world.crowd`           — 160 cheering ballpark fans in the outfield stands (1 draw call)
 *   - `material.ledBillboard` — animated RGB subpixel outfield jumbotron & wing LED displays
 *   - `world.flock`           — 24 soaring birds crossing the open-air ballpark sky (1 draw call)
 */
import {
  game,
  geometry,
  instances,
  material,
  primitives,
  world,
  type AuraColor,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { bleacherPlacements, scoreboardPlacement, type ParkSpec } from "./rules";

export interface DiamondLivingRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly crowdNodeId: string;
  readonly flockNodeId: string | null;
  triggerCheerWave(): void;
  step(
    dt: number,
    timeSec: number,
    handles: {
      readonly crowd: any;
      readonly flock: any;
    },
    reducedMotion: boolean
  ): void;
}

let activeLiving: DiamondLivingRuntime | null = null;

export function getActiveDiamondLiving(): DiamondLivingRuntime | null {
  return activeLiving;
}

function rgbToHex(r: number, g: number, b: number): AuraColor {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function createDiamondLivingBallpark(park: ParkSpec, accent: string): DiamondLivingRuntime {
  const seed = 0x7a12 + [...park.id].reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 23);
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

  // 1. world.crowd — 160 cheering ballpark fans seated across the outfield bleacher decks
  const bleachers = bleacherPlacements(park);
  const seats: [number, number, number][] = [];
  const targetFans = 160;
  if (bleachers.length > 0) {
    const perBleacher = Math.max(4, Math.ceil(targetFans / bleachers.length));
    for (const b of bleachers) {
      const alongX = Math.cos(b.yaw);
      const alongZ = -Math.sin(b.yaw);
      for (let k = 0; k < perBleacher && seats.length < targetFans; k += 1) {
        const frac = perBleacher > 1 ? k / (perBleacher - 1) - 0.5 : 0;
        const along = frac * 9.8;
        seats.push([
          b.bench[0] + alongX * along,
          b.bench[1] + 0.14,
          b.bench[2] + alongZ * along
        ]);
      }
    }
  }
  const crowd = world.crowd({
    seats: seats.length > 0 ? seats : undefined,
    count: seats.length > 0 ? undefined : 160,
    clips: ["idle", "cheer", "wave"],
    mode: "vat",
    excitement: 0.44,
    seed
  });
  const ctrl = crowd.controller;
  const proxy = crowd.handle.proxyMesh;
  const proxyGeo = geometry.define({
    positions: proxy.positions,
    normals: proxy.normals,
    uvs: proxy.uvs,
    indices: proxy.indices
  });
  const crowdTransforms: AuraTransformSpec[] = new Array(ctrl.count);
  const crowdColors: AuraColor[] = new Array(ctrl.count);
  for (let i = 0; i < ctrl.count; i += 1) {
    const i3 = i * 3;
    const px = ctrl.positions[i3]!;
    const py = ctrl.positions[i3 + 1]!;
    const pz = ctrl.positions[i3 + 2]!;
    const sc = ctrl.scales[i]! * 0.94;
    crowdTransforms[i] = {
      position: [px, py, pz],
      rotation: [0, Math.atan2(-px, -14 - pz), 0],
      scale: [sc, sc, sc]
    };
    crowdColors[i] = rgbToHex(ctrl.tints[i3]!, ctrl.tints[i3 + 1]!, ctrl.tints[i3 + 2]!);
  }
  const crowdNodeId = "diamond-living-crowd";
  nodes.push(
    instances
      .custom(proxyGeo, {
        name: crowdNodeId,
        transforms: crowdTransforms,
        colors: crowdColors,
        material: material.pbr({ color: "#ffffff", roughness: 0.8 }),
        castShadow: false,
        receiveShadow: true
      })
      .runtime(game.runtimeNode(crowdNodeId))
  );

  // 2. material.ledBillboard — animated outfield jumbotron marquee & left/right wing LED video boards
  const sb = scoreboardPlacement(park);
  const jumboMat = material.ledBillboard({
    pixelPitch: 7.2,
    scanlines: 0.28,
    glitch: 0.06,
    emissiveIntensity: 1.85,
    accentColor: accent,
    seed: seed + 19
  });
  nodes.push(
    primitives
      .plane({
        name: "diamond-jumbotron-led-crown",
        size: [10.6, 0.92],
        material: jumboMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(sb.screen[0], sb.screen[1] + 2.42, sb.screen[2] + 0.16),
    primitives
      .plane({
        name: "diamond-jumbotron-led-wing-l",
        size: [7.4, 2.5],
        material: jumboMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(sb.screen[0] - 11.4, sb.screen[1] - 0.05, sb.screen[2] + 1.4)
      .rotate(0, 0.2, 0),
    primitives
      .plane({
        name: "diamond-jumbotron-led-wing-r",
        size: [7.4, 2.5],
        material: jumboMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(sb.screen[0] + 11.4, sb.screen[1] - 0.05, sb.screen[2] + 1.4)
      .rotate(0, -0.2, 0)
  );

  // 3. world.flock — 24 soaring birds crossing the open-air ballpark sky
  let flockNodeId: string | null = null;
  let flockBuilder: ReturnType<typeof world.flock> | null = null;
  let flockTransforms: AuraTransformSpec[] = [];
  let flockColors: AuraColor[] = [];
  if (park.id !== "lunar" && park.id !== "dome") {
    const birdCount = 24;
    flockBuilder = world.flock({
      preset: "birds",
      count: birdCount,
      bounds: {
        min: [-68, 22, -108],
        max: [68, 44, -8]
      },
      wingFlapSpeed: 5.2,
      maxSpeed: 12.0,
      minSpeed: 6.0,
      neighborRadius: 9.0,
      separationRadius: 2.6,
      seed: seed + 53
    });
    const mesh = flockBuilder.handle.mesh;
    const birdGeo = geometry.define({
      positions: mesh.positions,
      normals: mesh.normals,
      uvs: mesh.uvs,
      indices: mesh.indices
    });
    const sys = flockBuilder.system;
    const palette: readonly AuraColor[] = ["#f0f4f8", "#d6e0ec", "#c2cedc"];
    flockTransforms = new Array(birdCount);
    flockColors = Array.from({ length: birdCount }, (_, i) => palette[i % palette.length]!);
    for (let i = 0; i < birdCount; i += 1) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      flockTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.45, Math.atan2(vx, vz), 0],
        scale: [1.35, 1.35, 1.35]
      };
    }
    flockNodeId = "diamond-sky-flock";
    nodes.push(
      instances
        .custom(birdGeo, {
          name: flockNodeId,
          transforms: flockTransforms,
          colors: flockColors,
          material: material.pbr({ color: "#ffffff", roughness: 0.72, doubleSided: true }),
          castShadow: false,
          receiveShadow: false
        })
        .runtime(game.runtimeNode(flockNodeId))
    );
  }

  let waveHold = 0;

  const runtime: DiamondLivingRuntime = {
    nodes,
    crowdNodeId,
    flockNodeId,
    triggerCheerWave(): void {
      waveHold = 3.5;
      ctrl.setExcitement(0.96);
      ctrl.triggerStadiumWave(0, 1.9, 0.85);
    },
    step(dt, timeSec, handles, reducedMotion): void {
      if (reducedMotion || dt <= 0) return;
      const stepDt = Math.min(dt, 0.05);
      if (waveHold > 0) {
        waveHold = Math.max(0, waveHold - stepDt);
        if (waveHold === 0) ctrl.setExcitement(0.44);
      }
      if (handles.crowd) {
        crowd.step(stepDt);
        for (let i = 0; i < ctrl.count; i += 1) {
          const i3 = i * 3;
          const px = ctrl.positions[i3]!;
          const py = ctrl.positions[i3 + 1]!;
          const pz = ctrl.positions[i3 + 2]!;
          const sc = ctrl.scales[i]! * 0.94;
          const bw = ctrl.blendWeights[i]!;
          const ph = ctrl.phaseOffsets[i]!;
          const hop = Math.abs(Math.sin(timeSec * (3.0 + bw * 3.6) + ph)) * (0.05 + bw * 0.24);
          crowdTransforms[i] = {
            position: [px, py + hop, pz],
            rotation: [0, Math.atan2(-px, -14 - pz), Math.sin(timeSec * 2.7 + ph) * 0.05 * bw],
            scale: [sc, sc * (1 + hop * 0.3), sc]
          };
        }
        handles.crowd.setInstances?.(crowdTransforms, crowdColors);
      }
      if (flockBuilder && handles.flock) {
        flockBuilder.step(stepDt);
        const sys = flockBuilder.system;
        for (let i = 0; i < sys.count; i += 1) {
          const i3 = i * 3;
          const vx = sys.velocities[i3]!;
          const vy = sys.velocities[i3 + 1]!;
          const vz = sys.velocities[i3 + 2]!;
          const horiz = Math.hypot(vx, vz) || 1;
          const flap = Math.sin(sys.wingPhases[i]!);
          flockTransforms[i] = {
            position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
            rotation: [-Math.atan2(vy, horiz) * 0.45, Math.atan2(vx, vz), flap * 0.22],
            scale: [1.35, 1.35 + flap * 0.26, 1.35]
          };
        }
        handles.flock.setInstances?.(flockTransforms, flockColors);
      }
    }
  };

  activeLiving = runtime;
  return runtime;
}
