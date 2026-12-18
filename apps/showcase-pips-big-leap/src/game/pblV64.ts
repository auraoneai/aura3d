/**
 * Aura3D 6.4.1 Storybook Meadow Enhancements for Pip's Big Leap.
 *
 * Genuinely mounts and updates Aura3D 6.4.1 systems & materials:
 *   - `world.grass` (meadow grass blades grounded on static grassy island tops)
 *   - `material.furShells` (multi-shell fuzzy moss mounds & woodland critter tufts on island tops)
 *   - `material.soapBubble` (iridescent floating pond & meadow soap bubbles)
 *   - `material.slimeGel` (bouncy gelatinous emerald lily/dewdrop pads crowning every bounce spring)
 *   - `material.subsurface` (translucent storybook mushroom caps & sunlit meadow leaves)
 *   - `audio.soundscape` (procedural woodland pentatonic ambient soundscape tracking Pip's listener pose)
 */
import {
  audio,
  game,
  material,
  primitives,
  scene,
  world
} from "@aura3d/engine";
import type { WorldSpec } from "./types.js";

export type PblSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

interface FloatingBubbleSlot {
  readonly id: string;
  readonly baseX: number;
  readonly baseY: number;
  readonly baseZ: number;
  readonly radius: number;
  readonly phase: number;
  readonly bobAmp: number;
}

export interface PblV64Runtime {
  readonly nodes: readonly PblSceneAddNode[];
  readonly bubbleIds: readonly string[];
  step(
    timeSeconds: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    getNode: (name: string) => { setPosition(x: number, y: number, z: number): unknown; setScale?(s: readonly [number, number, number]): unknown } | null
  ): void;
  dispose(): void;
}

export function createPblV64Enhancements(spec: WorldSpec, motionScale: number): PblV64Runtime {
  const nodes: PblSceneAddNode[] = [];
  const reduced = motionScale < 0.5;
  const seedBase = 64500 + spec.order * 83;

  // Static grassy/earth island platforms eligible for meadow grass, fuzzy moss & toadstools
  const staticIslands = spec.platforms.filter(
    (p) => !p.mover && !p.timed && (p.kind === undefined || p.kind === "grass" || p.kind === "earth" || p.kind === "wood" || p.kind === "starlight")
  );
  // 1. world.grass — meadow grass blades strictly bounded to solid static grassy island tops (zero floating blades in air gaps)
  const grassIslands = [...staticIslands]
    .filter((p) => p.w >= 2.2 && p.d >= 2.2)
    .sort((a, b) => b.w * b.d - a.w * a.d)
    .slice(0, 5);
  for (let i = 0; i < grassIslands.length; i += 1) {
    const p = grassIslands[i]!;
    const margin = Math.min(0.42, Math.min(p.w, p.d) * 0.14);
    const topY = p.y;
    const islandGrass = world.grass({
      id: `pbl-island-grass-${spec.id}-${i}`,
      name: `pbl-island-grass-${spec.id}-${i}`,
      heightAt: () => topY,
      bounds: {
        min: [p.x - p.w * 0.5 + margin, p.z - p.d * 0.5 + margin],
        max: [p.x + p.w * 0.5 - margin, p.z + p.d * 0.5 - margin]
      },
      resolution: 17,
      density: { low: 0, medium: 10, high: 18, ultra: 26 },
      radius: { low: 10, medium: 22, high: 34, ultra: 48 },
      bladeHeight: [0.14, 0.32],
      bladeWidth: 0.028,
      colorFromTerrain: false,
      tipColor: spec.id === "w6" ? "#8ce8d0" : "#9ae65e"
    });
    nodes.push(islandGrass);
  }

  // 2. material.furShells — multi-shell fuzzy moss cushions & woodland critter tufts on grassy island corners
  const shellLayers = 4;
  const furShellMats = Array.from({ length: shellLayers }, (_, layerIdx) =>
    material.furShells({
      layers: shellLayers,
      shellLayerOverride: layerIdx,
      length: 0.08,
      density: 72,
      taper: 1.5,
      droop: 0.25,
      rootColor: spec.id === "w6" ? "#1d4a46" : "#245722",
      tipColor: spec.id === "w6" ? "#72e0c4" : "#8ae05a",
      windStrength: reduced ? 0.02 : 0.14
    })
  );

  const mossIslands = staticIslands.slice(0, 5);
  for (let i = 0; i < mossIslands.length; i += 1) {
    const p = mossIslands[i]!;
    const side = i % 2 === 0 ? 1 : -1;
    const mx = p.x + side * Math.max(0.3, p.w * 0.34);
    const mz = p.z - Math.max(0.2, p.d * 0.28);
    const my = p.y + 0.06;
    for (let s = 0; s < shellLayers; s += 1) {
      nodes.push(
        primitives.sphere({
          name: `pbl-fur-moss-${i}-s${s}`,
          size: 0.38,
          params: { widthSegments: 10, heightSegments: 7 },
          material: furShellMats[s]!,
          castShadow: false,
          receiveShadow: true
        })
          .position(mx, my, mz)
          .scale([1.45, 0.56, 1.32])
      );
    }
  }

  // 3. material.soapBubble — iridescent floating pond & meadow soap bubbles drifting above waters & islands
  const soapBubbleMat = material.soapBubble({
    filmThicknessNm: [290, 740],
    swirlSpeed: reduced ? 0.15 : 0.95,
    filmIor: 1.33,
    baseOpacity: 0.24
  });

  const bubbleSlots: FloatingBubbleSlot[] = [];
  const bubbleAnchors: Array<readonly [number, number, number]> = [];
  for (const w of spec.waters ?? []) {
    bubbleAnchors.push([w.x - w.w * 0.2, w.y + 0.72, w.z - w.d * 0.15]);
    bubbleAnchors.push([w.x + w.w * 0.22, w.y + 0.95, w.z + w.d * 0.18]);
  }
  for (let i = 0; i < Math.min(4, staticIslands.length) && bubbleAnchors.length < 8; i += 1) {
    const p = staticIslands[i]!;
    bubbleAnchors.push([p.x + (i % 2 === 0 ? -1.1 : 1.1), p.y + 1.15 + (i % 3) * 0.28, p.z - 0.5]);
  }

  for (let i = 0; i < bubbleAnchors.length; i += 1) {
    const [bx, by, bz] = bubbleAnchors[i]!;
    const radius = 0.2 + (i % 3) * 0.065;
    const id = `pbl-soap-bubble-${i}`;
    bubbleSlots.push({
      id,
      baseX: bx,
      baseY: by,
      baseZ: bz,
      radius,
      phase: (seedBase + i * 19) * 0.37,
      bobAmp: reduced ? 0.04 : 0.18 + (i % 2) * 0.08
    });
    nodes.push(
      primitives.sphere({
        name: id,
        size: radius,
        params: { widthSegments: 14, heightSegments: 10 },
        material: soapBubbleMat,
        castShadow: false,
        receiveShadow: false
      })
        .position(bx, by, bz)
        .runtime(game.runtimeNode(id, { tags: ["v64", "bubble"] }))
    );
  }

  // 4. material.slimeGel — bouncy gelatinous emerald dewdrop pads crowning every bounce spring
  const slimeGelMat = material.slimeGel({
    wobble: reduced ? 0.12 : 0.72,
    color: "#5ce88a",
    transmission: 0.74,
    ior: 1.36
  });
  for (let i = 0; i < spec.springs.length; i += 1) {
    const spr = spec.springs[i]!;
    nodes.push(
      primitives.sphere({
        name: `pbl-slime-pad-${spr.id}`,
        size: 0.44,
        params: { widthSegments: 12, heightSegments: 8 },
        material: slimeGelMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(spr.x, spr.y + 0.36, spr.z)
        .scale([1.18, 0.44, 1.18])
    );
  }

  // 5. material.subsurface — translucent storybook mushroom caps & sunlit broad-leaf sprouts on island rims
  const mushroomCapSss = material.subsurface({
    preset: "wax",
    color: "#e65445",
    scatterColor: "#ffb068",
    distortion: 0.46,
    power: 2.1,
    thickness: 0.55
  });
  const stemMat = material.pbr({ color: "#f3e6cf", roughness: 0.82, metalness: 0 });
  const leafSss = material.subsurface({
    preset: "foliage",
    color: "#56b546",
    scatterColor: "#d6f274",
    distortion: 0.48,
    power: 2.2,
    thickness: 0.65
  });

  for (let i = 0; i < Math.min(5, staticIslands.length); i += 1) {
    const p = staticIslands[i]!;
    const side = i % 2 === 0 ? -1 : 1;
    const mx = p.x + side * Math.max(0.35, p.w * 0.36);
    const mz = p.z + Math.max(0.2, p.d * 0.24);
    nodes.push(
      primitives.cylinder({
        name: `pbl-sss-shroom-stem-${i}`,
        size: [0.14, 0.34, 0.14],
        material: stemMat,
        castShadow: false,
        receiveShadow: true
      }).position(mx, p.y + 0.16, mz),
      primitives.sphere({
        name: `pbl-sss-shroom-cap-${i}`,
        size: 0.32,
        params: { widthSegments: 12, heightSegments: 8 },
        material: mushroomCapSss,
        castShadow: false,
        receiveShadow: true
      })
        .position(mx, p.y + 0.36, mz)
        .scale([1.25, 0.58, 1.25]),
      primitives.sphere({
        name: `pbl-sss-leaf-cluster-${i}`,
        size: 0.28,
        params: { widthSegments: 10, heightSegments: 7 },
        material: leafSss,
        castShadow: false,
        receiveShadow: true
      })
        .position(mx - side * 0.42, p.y + 0.16, mz - 0.18)
        .scale([1.4, 0.52, 1.15])
    );
  }

  // 6. audio.soundscape — woodland pentatonic ambient soundscape tracking Pip's 3D listener pose
  const soundscape = audio.soundscape({
    masterGain: 0.32,
    limiterDb: -12,
    spatialAmbience: true,
    generativeScale: "pentatonic-major",
    rootMidi: 60,
    reverbWet: 0.34,
    reverbDecaySeconds: 2.1,
    seed: seedBase
  });
  const woodlandEvents = soundscape.generateChordProgression(12, 68, seedBase);
  for (const ev of woodlandEvents) {
    soundscape.scheduleEvent(ev);
  }
  const detachWake = typeof window !== "undefined" ? soundscape.attachWakeOnFirstInput(window) : () => {};

  return {
    nodes,
    bubbleIds: bubbleSlots.map((b) => b.id),
    step(timeSeconds, playerX, playerY, playerZ, getNode) {
      soundscape.setListener([playerX, playerY + 0.75, playerZ], [0, 0, -1]);
      for (let i = 0; i < bubbleSlots.length; i += 1) {
        const b = bubbleSlots[i]!;
        const handle = getNode(b.id);
        if (!handle) continue;
        const bobY = Math.sin(timeSeconds * 1.4 + b.phase) * b.bobAmp;
        const driftX = Math.cos(timeSeconds * 0.85 + b.phase) * (reduced ? 0.03 : 0.14);
        handle.setPosition(b.baseX + driftX, b.baseY + bobY, b.baseZ);
        if (!reduced && handle.setScale) {
          const squash = 1 + Math.sin(timeSeconds * 2.6 + b.phase) * 0.05;
          handle.setScale([squash, 1 / squash, squash]);
        }
      }
    },
    dispose() {
      detachWake();
      soundscape.dispose();
    }
  };
}
