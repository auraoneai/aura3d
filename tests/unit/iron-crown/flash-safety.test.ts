import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AuraSceneNode } from "@aura3d/engine";
import { arenaDriftingEmbersNodes, arenaSpectatorCrowdNodes, arenaStrikeShockwaveNodes, BOUNCE_INTENSITY, crimsonArenaBannerNodes, stepArenaDriftingEmbers, stepArenaSpectatorCrowd, STRIKE_RING, STRIKE_SHOCKWAVE_IDS, triggerArenaStrikeShockwave } from "../../../apps/showcase-iron-crown/src/game/colosseumVisuals";
import { calmInlays, GLOW_GAP_SECONDS, GlowPacer, HALL_COMFORT, INLAY, linearLuminance, OXBLOOD } from "../../../apps/showcase-iron-crown/src/game/flashSafety";
import { arenaBannerClothNodes } from "../../../apps/showcase-iron-crown/src/game/arena";
import { acesFilmicToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { IRON_CROWN_FEEL } from "../../../apps/showcase-iron-crown/src/game/feelTuning";
import { REFINED_LOOKS } from "../../../apps/showcase-iron-crown/src/game/refinedLook";
import { COLONNADE_TINT, STAGES } from "../../../apps/showcase-iron-crown/src/game/stages";
import { ironCrownVfxPresets } from "../../../apps/showcase-iron-crown/src/game/vfx";

/** Hits shake the ring lines and trophy cases, and lit rings spread over the floor (5.3 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-iron-crown/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(/g)).toHaveLength(1);
    // Both fighters stay sharp, each with an ellipse of its own.
    expect(main).toMatch(/^const comfort = new MotionComfort\(app, \{ subjects: 2, strength: HALL_COMFORT \}\);$/m);
    // A hit must not turn the hall into streaks: less than one frame of smear.
    expect(HALL_COMFORT.smear.seconds).toBeLessThan(1 / 60);
    expect(HALL_COMFORT.smear.longest).toBeLessThanOrEqual(0.016);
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

  it("sends the crowd's and the embers' colours with every update, so they never turn pale", () => {
    for (const id of ["crown-arena", "colosseum-ruins"] as const) {
      const authored = [arenaSpectatorCrowdNodes(id)[0], arenaDriftingEmbersNodes(id)[0]] as unknown as { instanceColors: string[]; instances: unknown[] }[];
      const sent: [unknown[], string[] | undefined][] = [];
      const resolve = () => ({ setInstances: (transforms: unknown[], colors?: string[]) => { sent.push([transforms, colors]); } }) as never;
      stepArenaSpectatorCrowd(resolve, 1 / 60, false);
      stepArenaDriftingEmbers(resolve, 1 / 60, false);
      expect(sent).toHaveLength(2);
      sent.forEach(([transforms, colors], i) => {
        expect(colors, id).toHaveLength(transforms.length);
        expect(colors).toEqual(authored[i]!.instanceColors);
      });
      for (const color of sent[0]![1]!) expect(linearLuminance(color)).toBeLessThan(0.1);
    }
  });

  it("keeps the banner gold and the colonnade dark against the black hall", () => {
    const { custom } = (crimsonArenaBannerNodes("crown-arena", false)[0] as unknown as { material: { custom: { glsl: { fragment: string }; wgsl: { fragment: string } } } }).material;
    for (const source of [custom.glsl.fragment, custom.wgsl.fragment]) {
      const [r, g, b] = source.match(/gold = vec3(?:<f32>)?\(([\d.]+), ([\d.]+), ([\d.]+)\)/)!.slice(1).map(Number);
      expect(0.2126 * r! + 0.7152 * g! + 0.0722 * b!).toBeLessThan(0.16);
    }
    expect(linearLuminance(COLONNADE_TINT)).toBeLessThan(0.35);
  });

  it("keeps the Crown's red cloth under the saturated-red step after the grade", () => {
    const grade = REFINED_LOOKS["crown-arena"]!.overrides.grade as { contrast: number; saturation: number };
    const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055), decode = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    /** The scanner's red value, (R - G - B) x 320, of a cloth colour under `light`; 20 is one red step. */
    const red = (linear: readonly number[], light: number) => {
      const shown = acesFilmicToneMapping(linear.map((v) => v * light) as unknown as readonly [number, number, number], 1).map((v) => clamp(encode(v) * grade.contrast + 0.5 - 0.5 * grade.contrast));
      const luma = 0.2126 * shown[0]! + 0.7152 * shown[1]! + 0.0722 * shown[2]!;
      const [r, g, b] = shown.map((v) => decode(clamp(luma + (v - luma) * grade.saturation)));
      return (r! - g! - b!) * 320;
    };
    const linear = (hex: string) => [1, 3, 5].map((i) => decode(parseInt(hex.slice(i, i + 2), 16) / 255));
    // The banner was recorded at about 0.6 of its albedo; the old crimson gave more than 100 there.
    expect(red([0.42, 0.028, 0.036], 0.6)).toBeGreaterThan(100);
    for (const cloth of [OXBLOOD.banner, linear(OXBLOOD.flag), linear(OXBLOOD.velvet)]) for (let light = 0.05; light <= 0.7; light += 0.05) expect(red(cloth, light)).toBeLessThan(16);
    const { custom } = (crimsonArenaBannerNodes("crown-arena", false)[0] as unknown as { material: { custom: { glsl: { fragment: string }; wgsl: { fragment: string } } } }).material;
    for (const source of [custom.glsl.fragment, custom.wgsl.fragment]) expect(source).toContain(`(${OXBLOOD.banner.join(", ")}) * weave`);
    expect(JSON.stringify(arenaBannerClothNodes(STAGES.find(({ id }) => id === "crown-arena")!, false))).toContain(OXBLOOD.flag);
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
