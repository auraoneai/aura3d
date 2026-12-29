/**
 * Aura Hoops 3D — Aura3D 6.4.0 Living Worlds, Signage & Combat VFX integration:
 *   - `world.crowd`           — 124 cheering courtside & upper-bleacher spectators (1 draw call)
 *   - `prefabs.neonSign`      — glowing extruded glass-tube "HOOPS" arena marquee with buzz flicker
 *   - `material.ledBillboard` — animated RGB subpixel arena scoreboard & courtside LED ribbon displays
 *   - `effects.shockwave`     — expanding refractive shockwave ring triggered on dunks & swishes
 */
import {
  effects,
  game,
  geometry,
  group,
  instances,
  material,
  prefabs,
  primitives,
  world,
  type AuraColor,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec,
  type AuraVec3
} from "@aura3d/engine";
import { BLEACHER_ROWS, BLEACHER_STANDS } from "./courtRigs";
import { HOOP_GLOW, NIGHT_CROWD_TINT } from "./diegetic";

export interface HoopsLivingRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly crowdNodeId: string;
  readonly neonNodeId: string;
  readonly shockwaveNodeId: string;
  triggerShockwave(origin: AuraVec3): void;
  swellCrowd(): void;
  step(
    dt: number,
    timeSec: number,
    handles: {
      readonly crowd: any;
      readonly neon: any;
      readonly shockwave: any;
    },
    reducedMotion: boolean
  ): void;
}

function rgbToHex(r: number, g: number, b: number): AuraColor {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function createHoopsLivingArena(options: {
  readonly venueId: string;
  readonly accent: string;
  readonly courtZ0: number;
  readonly rim: AuraVec3;
}): HoopsLivingRuntime {
  const { venueId, accent, courtZ0, rim } = options;
  const seed = 0x51a0 + [...venueId].reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17);
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

  // 1. world.crowd — 124 cheering spectators across upper bleacher rows + courtside baseline flanks
  const seats: [number, number, number][] = [];
  for (const [bx0, bz0, yaw] of BLEACHER_STANDS) {
    const backX = -Math.sin(yaw);
    const backZ = -Math.cos(yaw);
    const alongX = Math.cos(yaw);
    const alongZ = -Math.sin(yaw);
    // Two vibrant upper bleacher cheer rows behind the main risers
    for (let r = BLEACHER_ROWS; r < BLEACHER_ROWS + 2; r += 1) {
      const depth = 0.8 * r + 0.2;
      const y = 0.45 * (r + 1) + 0.06;
      const perRow = 14;
      for (let i = 0; i < perRow; i += 1) {
        const along = (i - (perRow - 1) * 0.5) * 0.86;
        seats.push([bx0 + backX * depth + alongX * along, y, bz0 + backZ * depth + alongZ * along]);
      }
    }
  }
  // Keep world.crowd strictly on the upper bleacher risers so sculpted courtside jersey fans remain unobstructed.

  const crowd = world.crowd({
    seats,
    clips: ["idle", "cheer", "wave"],
    mode: "vat",
    excitement: 0.46,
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
    const sc = ctrl.scales[i]! * 0.96;
    const px = ctrl.positions[i3]!;
    const py = ctrl.positions[i3 + 1]!;
    const pz = ctrl.positions[i3 + 2]!;
    const faceYaw = Math.atan2(0 - px, 3.6 - pz);
    crowdTransforms[i] = {
      position: [px, py, pz],
      rotation: [0, faceYaw, 0],
      scale: [sc, sc, sc]
    };
    crowdColors[i] = rgbToHex(ctrl.tints[i3]!, ctrl.tints[i3 + 1]!, ctrl.tints[i3 + 2]!);
  }
  const crowdNodeId = "hoops-living-crowd";
  nodes.push(
    instances
      .custom(proxyGeo, {
        name: crowdNodeId,
        transforms: crowdTransforms,
        colors: crowdColors,
        material: material.pbr({ color: options.venueId === "rucker" ? NIGHT_CROWD_TINT : "#ffffff", roughness: 0.78 }),
        castShadow: false,
        receiveShadow: true
      })
      .runtime(game.runtimeNode(crowdNodeId))
  );

  // 2. prefabs.neonSign — extruded glowing glass-tube "HOOPS" court marquee
  const neonNodeId = "hoops-neon-marquee";
  const neonSign = prefabs.neonSign({
    text: "HOOPS",
    color: accent,
    // Steady: the sign stands behind the backboard, where a buzzing tube adds flashes of its own.
    flicker: "steady",
    emissive: HOOP_GLOW.neon,
    tubeRadius: 0.024,
    letterHeight: 0.72,
    backingFrame: true,
    seed: seed + 13
  });
  const neonChildren: AuraNodeBuilder<AuraSceneNode>[] = [];
  if (neonSign.spec.backingGeometry) {
    const bg = neonSign.spec.backingGeometry;
    neonChildren.push(
      geometry.custom(
        geometry.define({
          positions: bg.positions,
          normals: bg.normals,
          uvs: bg.uvs,
          indices: bg.indices
        }),
        {
          name: "hoops-neon-backing",
          material: material.pbr({ color: "#141822", roughness: 0.52, metalness: 0.62 }),
          castShadow: false,
          receiveShadow: false
        }
      )
    );
  }
  const tg = neonSign.spec.tubeGeometry;
  neonChildren.push(
    geometry
      .custom(
        geometry.define({
          positions: tg.positions,
          normals: tg.normals,
          uvs: tg.uvs,
          indices: tg.indices
        }),
        {
          name: neonNodeId,
          material: material.pbr({
            color: accent,
            emissive: accent,
            emissiveIntensity: HOOP_GLOW.neon,
            roughness: 0.16
          }),
          castShadow: false,
          receiveShadow: false
        }
      )
      .runtime(game.runtimeNode(neonNodeId))
  );
  nodes.push(
    group("hoops-neon-marquee-group", neonChildren, { position: [0, 7.1, -12.15] })
  );

  // 3. material.ledBillboard — animated arena scoreboard fascia & baseline courtside LED ribbons
  const ledMat = material.ledBillboard({
    pixelPitch: 6.5,
    scanlines: 0.3,
    glitch: 0.08,
    emissiveIntensity: 1.75,
    accentColor: accent,
    seed: seed + 29
  });
  nodes.push(
    primitives
      .plane({
        name: "hoops-led-scoreboard-ribbon",
        size: [6.4, 0.52],
        material: ledMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(0, 4.02, -12.16),
    primitives
      .plane({
        name: "hoops-led-courtside-left",
        size: [4.6, 0.64],
        material: ledMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(-5.5, 0.42, courtZ0 - 1.08),
    primitives
      .plane({
        name: "hoops-led-courtside-right",
        size: [4.6, 0.64],
        material: ledMat,
        castShadow: false,
        receiveShadow: false
      })
      .position(5.5, 0.42, courtZ0 - 1.08)
  );

  // 4. effects.shockwave — expanding refractive shockwave ring on dunks & swishes
  const shockwaveNodeId = "hoops-rim-shockwave";
  const shockwave = effects.shockwave({
    name: shockwaveNodeId,
    origin: [rim[0], rim[1] - 0.1, rim[2]],
    maxRadius: 4.4,
    distortion: 0.44,
    duration: 0.56,
    ringWidth: 0.15,
    chromaticSplit: 0.18,
    tint: accent
  });
  // Start finished/hidden until a dunk or swish fires it
  shockwave.update(1.0);
  nodes.push(shockwave.runtime(game.runtimeNode(shockwaveNodeId)));

  let excitementHold = 0;

  return {
    nodes,
    crowdNodeId,
    neonNodeId,
    shockwaveNodeId,
    triggerShockwave(origin: AuraVec3): void {
      shockwave.trigger(origin);
    },
    swellCrowd(): void {
      excitementHold = 2.8;
      ctrl.setExcitement(0.96);
      ctrl.triggerStadiumWave(0, 2.2, 0.85);
    },
    step(dt, timeSec, handles, reducedMotion): void {
      const clampedDt = Math.min(Math.max(dt, 0), 0.05);
      if (excitementHold > 0) {
        excitementHold = Math.max(0, excitementHold - clampedDt);
        if (excitementHold === 0) ctrl.setExcitement(0.42);
      }

      if (handles.crowd && !reducedMotion && clampedDt > 0) {
        crowd.step(clampedDt);
        for (let i = 0; i < ctrl.count; i += 1) {
          const i3 = i * 3;
          const sc = ctrl.scales[i]! * 0.96;
          const bw = ctrl.blendWeights[i]!;
          const ph = ctrl.phaseOffsets[i]!;
          const px = ctrl.positions[i3]!;
          const py = ctrl.positions[i3 + 1]!;
          const pz = ctrl.positions[i3 + 2]!;
          const hop = Math.abs(Math.sin(timeSec * (3.2 + bw * 3.8) + ph)) * (0.04 + bw * 0.22);
          crowdTransforms[i] = {
            position: [px, py + hop, pz],
            rotation: [0, Math.atan2(-px, 3.6 - pz), Math.sin(timeSec * 3.0 + ph) * 0.05 * bw],
            scale: [sc, sc * (1 + hop * 0.32), sc]
          };
        }
        handles.crowd.setInstances?.(crowdTransforms, crowdColors);
      }

      if (handles.neon && !reducedMotion) {
        const flick = neonSign.handle.sampleFlicker(timeSec);
        handles.neon.setEmissive?.(accent, flick.effectiveEmissive);
      }

      if (handles.shockwave) {
        if (shockwave.shockwave.isActive()) {
          shockwave.update(clampedDt);
          const sw = shockwave.shockwave;
          handles.shockwave.setVisible?.(sw.isActive());
          try {
            handles.shockwave.setUniform?.("u_shockOrigin", [...sw.origin]);
            handles.shockwave.setUniform?.("u_shockParams", [
              sw.getCurrentRadius(),
              sw.getProgress(),
              sw.getCurrentDistortion(),
              sw.ringWidth
            ]);
          } catch { /* mock handle */ }
        } else {
          handles.shockwave.setVisible?.(false);
        }
      }
    }
  };
}
