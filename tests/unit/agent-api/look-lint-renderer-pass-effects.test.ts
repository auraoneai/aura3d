import { describe, expect, it } from "vitest";
import { CONSUMED_EFFECT_VALUES, lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import { PARTICLE_SYSTEM_EFFECTS, RENDERER_PASS_EFFECTS } from "../../../packages/engine/src/agent-api/vfx/lookLint";
import { lookLint } from "../../../packages/engine/src/contracts/looks";
import { registerPrd07LookLintRules } from "../../../packages/engine/src/agent-api/vfx/lookLint";
import { collectGeneratedCodeWarnings } from "../../../packages/engine/src/agent-api/looks/generatedCodeWarnings";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const RENDERER_PASS_CONSUMERS = new Set(["post", "scene-fog", "atmosphere", "decal-pass", "shadow-system", "scene-lighting", "uniform-driver"]);

describe("look/fake-effect-names: renderer-pass effects are never 'pixel-less'", () => {
  it("RENDERER_PASS_EFFECTS is exactly the consumed effects a renderer pass (not the particle system) draws", () => {
    const expected = CONSUMED_EFFECT_VALUES.filter((effect) => {
      const lowered = lowerEffectNode({ kind: "effect", effect, id: `probe-${effect}` });
      return lowered.type === "other" && RENDERER_PASS_CONSUMERS.has(lowered.consumer);
    });
    expect([...RENDERER_PASS_EFFECTS].sort()).toEqual([...expected].sort());
  });

  it("a running app reports no consumed effect as pixel-less", () => {
    const covered = new Set([...RENDERER_PASS_EFFECTS, ...PARTICLE_SYSTEM_EFFECTS]);
    expect(CONSUMED_EFFECT_VALUES.filter((effect) => !covered.has(effect))).toEqual([]);
  });

  it("fog/bloom/colour grade are not reported while an unbacked rain emitter still is", () => {
    registerPrd07LookLintRules();
    const scene = {
      nodes: [
        { kind: "effect", effect: "fog", name: "haze" },
        { kind: "effect", effect: "bloom", name: "glow" },
        { kind: "effect", effect: "color-grade", name: "grade" },
        { kind: "effect", effect: "rain", name: "storm" }
      ]
    } as unknown as AuraSceneSnapshot;
    const messages = lookLint(scene, { devicePixelRatio: 1, tierCap: 2, production: false, capabilities: { ambientAdditive: false, effectsPixelBacked: [] } })
      .map((finding) => finding.message).join("\n");
    expect(messages).not.toMatch(/"haze"|"glow"|"grade"/);
    expect(messages).toContain('effect node "storm" (rain) produced no pixels');
  });

  it("app warnings do not call a particle effect pixel-less before its lane has loaded", () => {
    registerPrd07LookLintRules();
    const scene = { nodes: [{ kind: "effect", effect: "pixel-vfx", name: "boom" }, { kind: "effect", effect: "sparkle-magic", name: "nope" }] } as unknown as AuraSceneSnapshot;
    const messages = collectGeneratedCodeWarnings(scene, resolveQrFlags({ options: ["looks", "vfx"] })).join("\n");
    expect(messages).not.toContain('"boom"');
    expect(messages).toContain('effect node "nope" (sparkle-magic) produced no pixels');
  });
});
