// The two environment nodes every app can need, apart from the other builders (`environments.ts`), so a scene that
// authors no image-based light does not carry them at startup.
import { AuraNodeBuilder } from "./builder.js";
import type { AuraEnvironmentNode } from "./types.js";

const fixed = (node: object): AuraNodeBuilder<AuraEnvironmentNode> => new AuraNodeBuilder<AuraEnvironmentNode>(node as AuraEnvironmentNode);

/** `environments.none()`: explicit zero-IBL opt-out (stylized/unlit scenes). */
export const noEnvironment = (options: { readonly name?: string } = {}): AuraNodeBuilder<AuraEnvironmentNode> =>
  fixed({ kind: "environment", environment: "none", name: options.name ?? "no environment", intensity: 0, background: false });

/** `environments.studio({ preset: "softbox", name })`, which `scene()` adds for a studio material without an environment. */
export const softboxEnvironment = (name: string): AuraNodeBuilder<AuraEnvironmentNode> =>
  fixed({ environment: "preset", preset: "softbox", kind: "environment", name, intensity: 1, background: false });
