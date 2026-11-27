// apps/aura-clash-showcase/src/v2/scene/world.ts — rooftop arena (T2.2).
// §6.9.3: metric arena (arenaScale 1.0), procedural skyline beyond a fog card,
// generated set pieces, two neon sign props (emissive practicals), wet clearcoat deck. The four root
// "shadow evidence" boxes and the spectator card are deleted; no parked
// nodes, no ambient fill — visibility comes from the rig in lighting.ts.
import { game, group, instances, material, model, primitives, type AuraNodeInput } from "@aura3d/engine";
import { assets } from "../../aura-assets.route";
import {
  BRAZIER_FLAME_MATERIAL, KO_TITLE_MATERIAL,
  FOG_CARD_MATERIAL, HIT_FLASH_MATERIAL, NEON_CYAN_MATERIAL, NEON_PINK_MATERIAL,
  ROOFTOP_DECK_MATERIAL, ROOFTOP_TRIM_MATERIAL, SKYLINE_MATERIAL, SKYLINE_WINDOW_MATERIAL
} from "./materials";

export const FIGHT_PLANE_Y = 0;
export const FIGHTER_TARGET_HEIGHT = 1.8;
export const STAGE_HALF_WIDTH = 3.4;
/** Runtime node names the fighting rig reads via ctx.subject(...). */
export const P1_NODE = "aura-clash-p1";
export const P2_NODE = "aura-clash-p2";
export const HIT_FLASH_NODE = "clash-hit-flash";
/** In-world KO title (§6.1 signature frame: "K O" in the world); parked below the deck until a knockout. */
export const KO_TITLE_NODE = "clash-ko-title";
/** Cap height of the K O letters (m). */
export const KO_TITLE_HEIGHT = 0.6;
/** Brazier flame cores: emissive practicals the frame loop flickers (pylon set pieces flank the fight plane). */
export const BRAZIER_FLAME_NODES = ["clash-brazier-flame-west", "clash-brazier-flame-east"] as const;
/** Skyline towers: [x, height, z, width]; staggered depth so the silhouette reads as a city, not a wall. */
const SKYLINE_TOWERS: readonly (readonly [number, number, number, number])[] = [
  [-7.6, 6.2, -9.4, 2.6], [-5.2, 8.4, -11.2, 2.2], [-2.6, 5.4, -8.6, 2.8], [0.2, 9.6, -12.4, 2.4],
  [2.9, 6.8, -9.8, 2.6], [5.4, 7.8, -11.6, 2.2], [7.9, 5.8, -9.0, 2.8]
];

export interface AuraClashWorldOptions {
  readonly playerStart?: readonly [number, number, number];
  readonly opponentStart?: readonly [number, number, number];
}

export function auraClashWorldNodes(o: AuraClashWorldOptions = {}): readonly AuraNodeInput[] {
  const p1 = o.playerStart ?? [-1.45, FIGHT_PLANE_Y, 0];
  const p2 = o.opponentStart ?? [1.45, FIGHT_PLANE_Y, 0];
  const nodes: AuraNodeInput[] = [];

  // Wet rooftop deck + parapet trim (backdrop: castShadow false).
  nodes.push(
    instances.box({
      name: "clash rooftop deck",
      material: ROOFTOP_DECK_MATERIAL,
      castShadow: false,
      receiveShadow: true,
      transforms: [{ position: [0, -0.06, 0], scale: [9.2, 0.12, 3.2] }]
    }),
    instances.box({
      name: "clash parapet trim",
      material: ROOFTOP_TRIM_MATERIAL,
      castShadow: false,
      receiveShadow: true,
      transforms: [
        { position: [0, 0.24, -1.62], scale: [9.2, 0.48, 0.12] },
        { position: [-4.54, 0.24, 0], scale: [0.12, 0.48, 3.2] },
        { position: [4.54, 0.24, 0], scale: [0.12, 0.48, 3.2] }
      ]
    })
  );

  // Neon sign practicals at x ±2.85 (emissive — they represent lit signs).
  nodes.push(
    instances.box({
      name: "clash neon sign pink",
      material: NEON_PINK_MATERIAL,
      castShadow: false,
      receiveShadow: false,
      transforms: [{ position: [-2.85, 1.9, -1.58], scale: [0.16, 1.5, 0.1] }]
    }),
    instances.box({
      name: "clash neon sign cyan",
      material: NEON_CYAN_MATERIAL,
      castShadow: false,
      receiveShadow: false,
      transforms: [{ position: [2.85, 1.9, -1.58], scale: [0.16, 1.35, 0.1] }]
    })
  );

  // Simplified rooftop skyline (§6.1 "dark simplified rooftop"): procedural tower slabs behind a fog card, a row
  // of lit window bands for city depth, and a rooftop AC/vent cluster on each flank of the deck. All backdrop
  // (castShadow false) and outside the fight lane (V12); the free downtown/rooftop GLBs are no longer drawn.
  nodes.push(
    instances.plane({
      name: "clash far fog card",
      material: FOG_CARD_MATERIAL,
      castShadow: false,
      receiveShadow: false,
      transforms: [{ position: [0, 2.1, -4.6], scale: [12.5, 5.2, 1] }]
    }),
    instances.box({
      name: "clash skyline slabs",
      material: SKYLINE_MATERIAL,
      castShadow: false,
      receiveShadow: false,
      transforms: SKYLINE_TOWERS.map(([x, h, z, w]) => ({ position: [x, h / 2 - 0.4, z] as [number, number, number], scale: [w, h, 0.9] as [number, number, number] }))
    }),
    instances.box({
      name: "clash skyline window bands",
      material: SKYLINE_WINDOW_MATERIAL,
      castShadow: false,
      receiveShadow: false,
      transforms: SKYLINE_TOWERS.flatMap(([x, h, z, w], i) =>
        [0.38, 0.62, 0.8].filter((_, k) => (i + k) % 3 !== 0).map((f) => ({
          position: [x, h * f - 0.4, z + 0.46] as [number, number, number],
          scale: [w * 0.78, 0.07, 0.02] as [number, number, number]
        })))
    }),
    instances.box({
      name: "clash rooftop vents",
      material: ROOFTOP_TRIM_MATERIAL,
      castShadow: true,
      receiveShadow: true,
      transforms: [
        { position: [-4.05, 0.32, 0.95], scale: [0.7, 0.64, 0.6] },
        { position: [-3.45, 0.2, 1.1], scale: [0.36, 0.4, 0.36] },
        { position: [4.0, 0.36, 0.9], scale: [0.8, 0.72, 0.62] }
      ]
    })
  );

  // Generated rooftop set pieces (route Idol set, previously unused): amber brazier pylons bracket the fight plane at
  // the parapet (§6.1 amber for danger and ceremony), the ceremony sign hangs centre-back over the stage, and two
  // speaker towers anchor the flanks. All sit behind the fight plane (z <= -1.2), outside the playable lane (V12).
  nodes.push(
    model(assets.clashBrazierPylon, {
      name: "clash brazier pylon west",
      role: "setDressing",
      scaleMode: "fit",
      targetHeight: 1.9,
      castShadow: true,
      receiveShadow: true
    }).position(-3.75, 0, -1.25).rotate(0, 0.35, 0),
    model(assets.clashBrazierPylon, {
      name: "clash brazier pylon east",
      role: "setDressing",
      scaleMode: "fit",
      targetHeight: 1.9,
      castShadow: true,
      receiveShadow: true
    }).position(3.75, 0, -1.25).rotate(0, -0.35, 0),
    model(assets.clashCeremonySign, {
      name: "clash ceremony sign",
      role: "setDressing",
      scaleMode: "fit",
      targetHeight: 2.3,
      castShadow: false,
      receiveShadow: true
    }).position(0, 0.42, -2.6),
    model(assets.clashSpeakerTower, {
      name: "clash speaker tower west",
      role: "setDressing",
      scaleMode: "fit",
      targetHeight: 2.9,
      castShadow: true,
      receiveShadow: true
    }).position(-4.9, 0, -2.4).rotate(0, 0.5, 0),
    model(assets.clashSpeakerTower, {
      name: "clash speaker tower east",
      role: "setDressing",
      scaleMode: "fit",
      targetHeight: 2.9,
      castShadow: true,
      receiveShadow: true
    }).position(4.9, 0, -2.4).rotate(0, -0.5, 0),
    ...BRAZIER_FLAME_NODES.map((id, i) =>
      primitives.sphere({
        name: id,
        material: BRAZIER_FLAME_MATERIAL,
        castShadow: false,
        receiveShadow: false
      }).position(i === 0 ? -3.75 : 3.75, 1.95, -1.25).scale([0.32, 0.22, 0.32])
        .runtime(game.runtimeNode(id, { tags: ["fx", "brazier", "practical"] }))
    ),
    koTitleNode().position(0, -6, -0.9)
      .runtime(game.runtimeNode(KO_TITLE_NODE, { tags: ["ceremony", "ko-title"] }))
  );

  // Fighters (kept UBC rigs; position/facing driven by the kit each frame).
  nodes.push(
    model(assets.clashJadeFighterA, {
      name: P1_NODE,
      role: "primaryCharacter",
      scaleMode: "fit",
      targetMaxDimension: FIGHTER_TARGET_HEIGHT,
      castShadow: true,
      receiveShadow: true
    }).position(...p1).rotate(0, Math.PI / 2, 0)
      .runtime(game.runtimeNode(P1_NODE, { tags: ["fighter", "player", "typed-asset"] })),
    model(assets.clashMagentaFighterA, {
      name: P2_NODE,
      role: "primaryCharacter",
      scaleMode: "fit",
      targetMaxDimension: FIGHTER_TARGET_HEIGHT,
      castShadow: true,
      receiveShadow: true
    }).position(...p2).rotate(0, -Math.PI / 2, 0)
      .runtime(game.runtimeNode(P2_NODE, { tags: ["fighter", "opponent", "typed-asset"] }))
  );

  // §14.4 hit flash: runtime-toggled light-representing sphere (the engine's
  // point lights aren't runtime-togglable); parked under the deck between
  // hits, parked at the contact point for exactly 80 ms when one lands.
  nodes.push(
    primitives.sphere({
      name: HIT_FLASH_NODE,
      material: HIT_FLASH_MATERIAL,
      castShadow: false,
      receiveShadow: false
    }).position(0, -3, 0).scale(0.34)
      .runtime(game.runtimeNode(HIT_FLASH_NODE, { tags: ["fx", "hit-flash"] }))
  );
  return nodes;
}

/** Bold K outline in a unit cap height (stem 0.22 wide, arm and leg meeting at the stem). */
const K_OUTLINE: readonly (readonly [number, number])[] = [
  [0, 0], [0.22, 0], [0.22, 0.36], [0.33, 0.47], [0.58, 0], [0.85, 0], [0.49, 0.62],
  [0.8, 1], [0.54, 1], [0.22, 0.6], [0.22, 1], [0, 1]
];
const K_WIDTH = 0.85;
const O_WIDTH = 0.84;
const LETTER_GAP = 0.3;

/** Ellipse ring points (unit cap height), counter-clockwise; reversed for the counter (hole). */
function ellipse(cx: number, cy: number, rx: number, ry: number, segments = 48): [number, number][] {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as [number, number];
  });
}

/**
 * The in-world "K O": two beveled vector letters (extruded contours), centred on the node origin so the ceremony can
 * place and scale it as one piece. Vector outlines keep the edges clean at card size, unlike the 5x7 bitmap glyphs
 * of the built-in text atlas.
 */
function koTitleNode() {
  const h = KO_TITLE_HEIGHT;
  const left = -(K_WIDTH + LETTER_GAP + O_WIDTH) / 2;
  const at = (x: number, y: number): [number, number] => [(left + x) * h, (y - 0.5) * h];
  const oX = K_WIDTH + LETTER_GAP;
  // Bevels are on by default for contour extrusion; these set a thin rounded edge that catches the key light.
  const extrusion = { depth: 0.07, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 3 } as const;
  return group(KO_TITLE_NODE, [
    primitives.extrude({
      name: `${KO_TITLE_NODE}-k`,
      material: KO_TITLE_MATERIAL,
      castShadow: false,
      params: { ...extrusion, shape: K_OUTLINE.map(([x, y]) => at(x, y)) }
    }),
    primitives.extrude({
      name: `${KO_TITLE_NODE}-o`,
      material: KO_TITLE_MATERIAL,
      castShadow: false,
      params: {
        ...extrusion,
        shape: {
          shape: ellipse(oX + O_WIDTH / 2, 0.5, O_WIDTH / 2, 0.5).map(([x, y]) => at(x, y)),
          holes: [ellipse(oX + O_WIDTH / 2, 0.5, 0.2, 0.29).reverse().map(([x, y]) => at(x, y))]
        }
      }
    })
  ]);
}
