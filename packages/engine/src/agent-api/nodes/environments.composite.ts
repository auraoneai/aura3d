// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — WP-3b pure leaf: inlines the
// pure `environments.prefiltered` node builder and delegates `environments.pmrem`
// and world biome builders via runtime registry symbols so minimal
// `environments.none()` consumers never statically import `@aura3d/rendering`
// or `contracts/flags.ts`.

import type { PmremOptions, PrefilteredEnvironment } from "@aura3d/rendering";
import type { AuraEnvironmentMapPreset, AuraEnvironmentNode, AuraEnvironmentOptions } from "./types.js";
import type { AuraEnvironmentOptionsV2 } from "./environments.js";
import type { worldEnvBuilders as WorldEnvBuildersShape } from "./environments.world.js";
import type { AuraPmremGenerator, AuraPrefilteredEnvironmentNode } from "../environmentsPrefiltered.js";
import { AuraNodeBuilder } from "./builder.js";
import { envSourceBuilders } from "./environments.js";
import { lazyNamespace } from "../lazyNamespace.js";

const PMREM_FACTORY_KEY = Symbol.for("aura3d.environments.pmremFactory");
const WORLD_ENV_BUILDERS_KEY = Symbol.for("aura3d.environments.worldBuilders");

type PmremFactory = (defaults?: PmremOptions) => AuraPmremGenerator;

function getWorldEnvBuilders(): typeof WorldEnvBuildersShape | undefined {
  return (globalThis as Record<symbol, typeof WorldEnvBuildersShape | undefined>)[WORLD_ENV_BUILDERS_KEY];
}

const worldEnvCompositeBuilders: typeof WorldEnvBuildersShape = {
  outdoor: (options = {}) => {
    const builders = getWorldEnvBuilders();
    return builders ? builders.outdoor(options) : envSourceBuilders.studio(options as AuraEnvironmentOptions);
  },
  room: (options = {}) => {
    const builders = getWorldEnvBuilders();
    return builders ? builders.room(options) : envSourceBuilders.studio(options as AuraEnvironmentOptions);
  },
  space: (options = {}) => {
    const builders = getWorldEnvBuilders();
    return builders ? builders.space(options) : envSourceBuilders.studio(options as AuraEnvironmentOptions);
  },
  underwater: (options = {}) => {
    const builders = getWorldEnvBuilders();
    return builders ? builders.underwater(options) : envSourceBuilders.studio(options as AuraEnvironmentOptions);
  }
};

const prefilteredCompositeBuilders = {
  pmrem: (defaults: PmremOptions = {}): AuraPmremGenerator => {
    const factory = (globalThis as Record<symbol, PmremFactory | undefined>)[PMREM_FACTORY_KEY];
    if (!factory) {
      throw new Error("environments.pmrem requires the renderer PMREM generator (load `@aura3d/engine/renderer` or the full `@aura3d/engine` surface).");
    }
    return factory(defaults);
  },
  prefiltered: (environment: PrefilteredEnvironment, options: AuraEnvironmentOptionsV2 = {}): AuraNodeBuilder<AuraEnvironmentNode> => {
    if (environment?.kind !== "aura-prefiltered-environment") {
      throw new TypeError("environments.prefiltered expects an environment made by environments.pmrem() or createPmremGenerator()");
    }
    const node: AuraPrefilteredEnvironmentNode = {
      kind: "environment",
      environment: "prefiltered",
      prefiltered: environment,
      name: options.name ?? "prefiltered environment",
      intensity: options.intensity ?? 1,
      ...(options.diffuseIntensity !== undefined ? { diffuseIntensity: options.diffuseIntensity } : {}),
      ...(options.specularIntensity !== undefined ? { specularIntensity: options.specularIntensity } : {}),
      ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
      background: options.background ?? false,
      ...(options.color ? { color: options.color } : {})
    };
    return new AuraNodeBuilder<AuraEnvironmentNode>(node as unknown as AuraEnvironmentNode);
  }
} as const;

export const environments = /* @__PURE__ */ lazyNamespace(() => ({
  ...envSourceBuilders,
  ...worldEnvCompositeBuilders,
  ...prefilteredCompositeBuilders
} as const));

export const environmentMapPresets: readonly AuraEnvironmentMapPreset[] = [
  { id: "studio", label: "Studio softbox IBL", purpose: ["studio", "rubber", "fabric"], intensity: 1.15, color: "#f8fbff", evidence: "neutral broad highlights for product and material staging" },
  { id: "material-lab", label: "Material lab IBL", purpose: ["chrome", "glass", "clearcoat"], intensity: 1.35, color: "#ffffff", evidence: "white, dark, warm, and cool reflection-card balance" },
  { id: "product-hero", label: "Product hero IBL", purpose: ["product", "sneaker", "turntable"], intensity: 1.2, color: "#eef6ff", evidence: "soft product photography reflections and controlled plinth contact" },
  { id: "night-cinematic", label: "Night cinematic IBL", purpose: ["neon", "city-night", "particles"], intensity: 0.78, color: "#78d7ff", evidence: "cool low-key environment with room for emissive lighting" },
  { id: "metal-studio", label: "Metal studio IBL", purpose: ["metal", "chrome", "brushed-metal"], intensity: 1.42, color: "#f8fbff", evidence: "bright and dark reflection shapes for mirror metal readability" },
  { id: "glass-studio", label: "Glass studio IBL", purpose: ["glass", "frosted-glass", "clear-glass"], intensity: 1.28, color: "#d8f7ff", evidence: "contrast cards and cool tint for transparency/refraction cues" }
];
