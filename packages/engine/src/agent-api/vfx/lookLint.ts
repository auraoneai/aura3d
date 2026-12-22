// PRD-07 P1-T18 — look-lint rule `look/fake-effect-names` (PRD-07 §6.8).
// Lane 07 owns this code (C-34) and its registration replaces the lane-13
// default, so it must keep that default's coverage (#879). It flags:
// (a) any node, including groups and their children, whose name matches the
//     PRD-13 research §4.4 fake-effect names / stems (`isFakeEffectName`);
// (b) `primitive` nodes named like VFX — the tell that a scene fakes an
//     effect with geometry;
// (c) particle-system `effect` nodes whose effect kind never produced pixels this frame
//     (`capabilities.effectsPixelBacked`). Effects a renderer pass draws itself (post chain, fog, atmosphere,
//     decals, shadow and lighting systems, uniform drivers: `RENDERER_PASS_EFFECTS`) are not particle output and are
//     never reported as pixel-less.
// One finding per node; a node is reported at most once.

import { registerLookLintRule, type AuraLookLintContext, type AuraLookLintFinding } from "../../contracts/looks";
// Pure data + matcher (no registration side effects). Imported by module path,
// not through `lanes/prd13`, so loading lane 07 never installs lane 13.
import { isFakeEffectName } from "../looks/fakeEffectNames.js";
import type { AuraSceneSnapshot } from "../index";

const FAKE_NAME = /spark|smoke|fire|rain|snow|explosion|trail|fog|sky/i;

/**
 * Effect values whose consumer is a renderer pass rather than the particle system (`lowerEffectNode` consumers post,
 * scene-fog, atmosphere, decal-pass, shadow-system, scene-lighting and uniform-driver). Kept in step with the lowering
 * by tests/unit/agent-api/look-lint-renderer-pass-effects.test.ts.
 */
export const RENDERER_PASS_EFFECTS: ReadonlySet<string> = new Set([
  "decal", "gpu-decal", "gpu-decal-pool", "fogVolume", "fog", "volumetric-fog", "height-fog", "wetness",
  "contact-shadows", "virtual-shadow-maps", "shadow-atlas", "ray-traced-shadows",
  "clustered-lighting", "global-illumination", "lightmap-bake", "radiance-cache", "voxel-reflections",
  "audio-reactive", "underwater", "bloom", "indirect-light", "ambient-occlusion", "contact-occlusion", "color-grade",
  "anti-alias", "outline", "screen-space-reflections", "depth-of-field", "motion-blur", "vignette", "film-grain",
  "chromatic-aberration", "god-rays", "pixelation", "halftone", "dot-screen", "glitch", "transition", "lens-dirt",
  "mask", "clear-mask", "afterimage"
]);

/**
 * Effect values the particle, beam, ribbon and mesh passes draw once the particle render hook is installed: what
 * `capabilities.effectsPixelBacked` reports for a running app. With {@link RENDERER_PASS_EFFECTS} this covers every value
 * `lowerEffectNode` consumes (kept in step by the same test); `motion-trail` is the legacy name of `trail`.
 */
export const PARTICLE_SYSTEM_EFFECTS: readonly string[] = [
  "rain", "snow", "particles", "motion-trail", "flipbook-sprite", "pixel-vfx", "gpu-compute-particles",
  "light-beam", "lightCone", "auroraRibbon", "trail", "meshParticles"
];

interface LintNode {
  readonly kind?: string;
  readonly effect?: string;
  readonly name?: string;
  readonly children?: readonly LintNode[];
}

/** Every node in scene order, groups included (fake names hide on either). */
function allNodes(nodes: readonly LintNode[]): LintNode[] {
  const out: LintNode[] = [];
  const walk = (list: readonly LintNode[]): void => {
    for (const node of list) {
      out.push(node);
      if (node.kind === "group" && Array.isArray(node.children)) walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

function finding(message: string, name: string): AuraLookLintFinding {
  return { code: "look/fake-effect-names", message, severity: "warning", nodes: [name] } as AuraLookLintFinding;
}

function lintScene(scene: AuraSceneSnapshot, ctx: AuraLookLintContext): AuraLookLintFinding[] {
  const findings: AuraLookLintFinding[] = [];
  const pixelBacked = ctx.capabilities?.effectsPixelBacked ?? [];
  for (const node of allNodes((scene.nodes ?? []) as readonly LintNode[])) {
    const name = node.name ?? "";
    if (node.kind === "primitive") {
      const fake = name.match(FAKE_NAME)?.[0]?.toLowerCase();
      if (fake) {
        findings.push(finding(`primitive node "${name}" names "${fake}" — use an effect node (${fake === "rain" || fake === "snow" ? fake : "particles"}) so the effect produces pixels`, name));
        continue;
      }
    }
    if (node.kind === "effect") {
      const effect = node.effect ?? "";
      if (effect && !RENDERER_PASS_EFFECTS.has(effect) && !pixelBacked.includes(effect)) {
        findings.push(finding(`effect node "${name}" (${effect}) produced no pixels — it is not in capabilities.effectsPixelBacked`, name));
        continue;
      }
    }
    if (isFakeEffectName(node.name)) {
      findings.push(finding(`${node.kind ?? "node"} "${name}" imitates an engine feature (research §4.4 fake-effect name) — use the real feature`, name));
    }
  }
  return findings;
}

export function registerPrd07LookLintRules(): void {
  try {
    registerLookLintRule({ code: "look/fake-effect-names", owner: "prd07", run: (scene, ctx) => lintScene(scene, ctx) });
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith("LOOK_RULE_DUPLICATE"))) throw error;
  }
}
