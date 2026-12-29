import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AuraSceneNode } from "@aura3d/engine";
import { arenaStrikeShockwaveNodes, BOUNCE_INTENSITY, STRIKE_RING, STRIKE_SHOCKWAVE_IDS, triggerArenaStrikeShockwave } from "../../../apps/showcase-iron-crown/src/game/colosseumVisuals";
import { calmInlays, GLOW_GAP_SECONDS, GlowPacer, INLAY, linearLuminance } from "../../../apps/showcase-iron-crown/src/game/flashSafety";
import { IRON_CROWN_FEEL } from "../../../apps/showcase-iron-crown/src/game/feelTuning";
import { REFINED_LOOKS } from "../../../apps/showcase-iron-crown/src/game/refinedLook";
import { STAGES } from "../../../apps/showcase-iron-crown/src/game/stages";
import { ironCrownVfxPresets } from "../../../apps/showcase-iron-crown/src/game/vfx";

/** Hits shake the ring lines and trophy cases, and lit rings spread over the floor (5.3 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-iron-crown/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(/g)).toHaveLength(1);
    // Both fighters stay sharp, each with an ellipse of its own.
    expect(main).toMatch(/^const comfort = new MotionComfort\(app, \{ subjects: 2 \}\);$/m);
    expect(main.match(/comfort\.update\(/g)).toHaveLength(1);
    expect(main.slice(main.indexOf("onRenderTermination"))).toContain("comfort.dispose();");
  });

  it("keeps strike rings dimmer and smaller than a floor-wide flash", () => {
    const linear = (hex: string) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    for (const { radius, tint } of Object.values(STRIKE_RING)) {
      const [r, g, b] = linear(tint);
      expect(0.2126 * r! + 0.7152 * g! + 0.0722 * b!).toBeLessThan(0.25);
      expect(radius).toBeLessThanOrEqual(3.5);
    }
  });

  it("keeps every glowing floor inlay close to the deck's brightness on every venue", () => {
    type Mat = { color: string; emissive: string; emissiveIntensity: number; metallic: number };
    for (const stage of STAGES) for (const deck of [stage.originalDressing, stage.dressing]) {
      const before = deck as readonly AuraSceneNode[], after = calmInlays(before);
      const changed = after.filter((node, i) => node !== before[i]) as unknown as { name: string; material: Mat }[];
      expect(changed.length, stage.id).toBeGreaterThanOrEqual(8);
      for (const { name, material } of changed) {
        expect(linearLuminance(material.emissive) * material.emissiveIntensity, name).toBeLessThanOrEqual(INLAY.glow * 1.02);
        expect(linearLuminance(material.color), name).toBeLessThanOrEqual(INLAY.albedo * 1.1);
        expect(material.metallic, name).toBeLessThanOrEqual(0.2);
      }
      // Nothing on the deck itself was missed.
      const deckGlow = after.filter((node) => String((node as { name?: string }).name).startsWith(`${stage.id}-`)) as unknown as { name: string; material?: Partial<Mat> }[];
      for (const { name, material } of deckGlow) if (material?.emissive) expect(linearLuminance(material.emissive) * (material.emissiveIntensity ?? 1), name).toBeLessThanOrEqual(INLAY.glow * 1.02);
    }
    expect(BOUNCE_INTENSITY).toBeLessThanOrEqual(0.2);
    expect(REFINED_LOOKS["crown-arena"]!.mirror).toBeLessThanOrEqual(0.35);
  });

  it("lets the big glows through at most twice in any second, however fast the hits come, and always for a K.O.", () => {
    const pacer = new GlowPacer(), glows: number[] = [];
    for (let t = 0; t < 10; t += 1 / 6) if (pacer.allow(t)) glows.push(t);
    for (const start of glows) expect(glows.filter((t) => t >= start && t < start + 0.999).length).toBeLessThanOrEqual(2);
    expect(glows.length).toBeGreaterThan(10);
    expect(GLOW_GAP_SECONDS).toBeGreaterThanOrEqual(0.4);
    const last = glows.at(-1)!;
    expect(pacer.allow(last + 0.1)).toBe(false);
    expect(pacer.allow(last + 0.1, true)).toBe(true);
    expect(pacer.allow(last + 0.2)).toBe(false);
  });

  it("keeps the K.O. ring for the K.O.", () => {
    arenaStrikeShockwaveNodes();
    const used: string[] = [];
    const node = { setPosition: () => node, setScale: () => node, setVisible: () => node, setUniform: () => undefined };
    const resolve = (id: string) => { used.push(id); return node as never; };
    for (let i = 0; i < 4; i++) triggerArenaStrikeShockwave(resolve, [0, 1, 0], false);
    expect(new Set(used)).toEqual(new Set([STRIKE_SHOCKWAVE_IDS[0]]));
    triggerArenaStrikeShockwave(resolve, [0, 1, 0], true);
    expect(used.at(-1)).toBe(STRIKE_SHOCKWAVE_IDS[1]);
  });

  it("keeps the lights and screen flashes that repeat with hits faint", () => {
    const presets = ironCrownVfxPresets({ reducedMotion: false, reducedFlash: false, lowTier: false });
    const light = (kind: keyof typeof presets) => Number(presets[kind].layers.find((layer) => layer.type === "light")!.intensity);
    expect(light("ic-forge-spark")).toBeLessThanOrEqual(1);
    expect(light("ic-special-burst")).toBeLessThanOrEqual(2);
    for (const event of ["hit-light", "hit-heavy"]) expect(Number((IRON_CROWN_FEEL[event]!.screen as { flash?: number }).flash ?? 0)).toBeLessThanOrEqual(0.01);
  });

  it("scales the hit rim from the venue's own back light instead of adding a fixed burst", () => {
    const main = readFileSync(new URL("../../../apps/showcase-iron-crown/src/main.ts", import.meta.url), "utf8");
    expect(main).toContain("intensity: baseRim * (1 + 0.25 * rimIntensity)");
  });
});
