import { material, text3D, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";

/**
 * H47-H1 (in-world part): the court name painted on the far apron in the court's tag colour (every court) and an SDF
 * score on the Rucker scoreboard rig (the one court with a scoreboard). The score node is rebuilt only when the score
 * text changes (`scoreboardText`), so the in-world score always equals the DOM score bug. Draws: +1 name per court,
 * +1 score at Rucker.
 */
export const SCOREBOARD_NODE_ID = "court-score-sdf";
export const COURT_NAME_NODE_ID = "court-name-paint";

/**
 * Glow of the big board behind the Rucker basket and of what hangs in front of it. The camera rises and drops after a shot, so
 * every edge here swings over the night sky several times a second: the board stays close to the sky's brightness (under the 0.1
 * luminance step that counts as a flash, WCAG 2.3.1) and only the small score digits stand out.
 */
export const BOARD_GLOW = { color: "#ff8c24", intensity: 0.15 } as const;
export const SCORE_GLOW = { color: "#ffd257", intensity: 0.6 } as const;
/** Brightness of the rim spark card at strength 1. */
export const RIM_SPARK_GLOW = 0.25;
/**
 * Lit lines on and behind the hoop. They are thin and close together, so when the replay camera pans each one crosses the same
 * spot in turn: every line is a flash there. They keep their hues but stay dim.
 */
export const HOOP_GLOW = { boardFrame: 0.3, clockDigits: 0.9, clockBars: 0.4, clockTrim: 0.35, readout: 0.6, neon: 0.6 } as const;
/** Share of the light on Rucker's crowd: the bright clothes stand right under the board and pan past with it at night. */
export const NIGHT_CROWD_LIGHT = 0.35;
/** The same share as a tint (linear 0.35 in sRGB), for crowd pieces lit by the scene. */
export const NIGHT_CROWD_TINT = "#a0a0a0";
/** Tint of the lamp that shows through the glass: at full strength it was a white bar in the middle of the board. */
export const BEHIND_GLASS_LAMP = "#3a3a3a";

export function scoreboardText(home: number, away: number, lab: boolean): string {
  return `${home}  ${lab ? "-" : away}`;
}

export function scoreboardNode(text: string): AuraNodeBuilder<AuraSceneNode> {
  return text3D(text, {
    name: SCOREBOARD_NODE_ID,
    size: 0.86,
    depth: 0.018,
    letterSpacing: 0.06,
    backend: "sdf",
    material: material.emissive({ color: "#2c1705", emissive: SCORE_GLOW.color, emissiveIntensity: SCORE_GLOW.intensity, practical: true })
  })
    .position(0, 5.4, -12.12)
    // A stable runtime id is what `app.nodes.remove(SCOREBOARD_NODE_ID)` keys on. Without it each rebuilt score was added under
    // an auto `runtime-add-N` id, so the next remove missed it and stale scores stacked (duplicate texture-streaming candidates).
    .runtime({ id: SCOREBOARD_NODE_ID }) as unknown as AuraNodeBuilder<AuraSceneNode>;
}

export function courtNameNode(label: string, color: string, apronZ: number): AuraNodeBuilder<AuraSceneNode> {
  return text3D(label.toUpperCase(), {
    name: COURT_NAME_NODE_ID,
    size: 0.85,
    depth: 0.004,
    letterSpacing: 0.12,
    backend: "sdf",
    material: material.pbr({ color, roughness: 0.82, opacity: 0.78 })
  }).position(0, 0.018, apronZ).rotate(-Math.PI / 2, 0, 0) as unknown as AuraNodeBuilder<AuraSceneNode>;
}
