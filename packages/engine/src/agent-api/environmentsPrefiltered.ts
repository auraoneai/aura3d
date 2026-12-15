// r187 parity (s11): a prefiltered environment (PMREM) as a scene environment, and the generator that builds one.
// This module lives beside nodes/, not inside it: node builders may only type-import the renderer, and the generator calls it.

import { createPmremGenerator, type PmremCubeSource, type PmremEquirectSource, type PmremGenerator, type PmremOptions, type PrefilteredEnvironment, type Texture } from "@aura3d/rendering";
import { AuraNodeBuilder } from "./nodes/builder.js";
import type { AuraEnvironmentNode } from "./nodes/types.js";
import type { AuraEnvironmentNodeV2, AuraEnvironmentOptionsV2 } from "./nodes/environments.js";

/** Scene node emitted by `environments.prefiltered(...)`: it carries the live environment the compiler binds. */
export interface AuraPrefilteredEnvironmentNode extends Omit<AuraEnvironmentNodeV2, "environment"> {
  readonly environment: "prefiltered";
  readonly prefiltered: PrefilteredEnvironment;
}

/** A `texture.data(...)` handle, or anything else that wraps a device texture. */
interface TextureCarrier { readonly texture: Texture }

/** A `texture.*` handle stands for its device texture; plain data and textures pass through. */
function unwrap<T>(source: T | Texture | TextureCarrier): T | Texture {
  const carried = (source as Partial<TextureCarrier> | null)?.texture;
  return carried !== undefined && typeof carried === "object" && "dimension" in carried ? carried : source as T | Texture;
}

/** The PMREM generator of `environments.pmrem()`: it also accepts `texture.data` / `texture.cube` handles as sources. */
export interface AuraPmremGenerator extends Omit<PmremGenerator, "fromEquirectangular" | "fromCubemap" | "fromEquirectangularAsync" | "fromCubemapAsync"> {
  fromEquirectangular(source: PmremEquirectSource | Texture | TextureCarrier, options?: PmremOptions): PrefilteredEnvironment;
  fromEquirectangularAsync(source: PmremEquirectSource | Texture | TextureCarrier, options?: PmremOptions): Promise<PrefilteredEnvironment>;
  fromCubemapAsync(source: PmremCubeSource | Texture | TextureCarrier, options?: PmremOptions): Promise<PrefilteredEnvironment>;
  fromCubemap(source: PmremCubeSource | Texture | TextureCarrier, options?: PmremOptions): PrefilteredEnvironment;
}

/** True for a node made by `environments.prefiltered(...)`. */
export function isPrefilteredEnvironmentNode(node: unknown): node is AuraPrefilteredEnvironmentNode {
  const candidate = node as { readonly kind?: unknown; readonly environment?: unknown; readonly prefiltered?: { readonly kind?: unknown } } | null;
  return candidate?.kind === "environment" && candidate.environment === "prefiltered" && candidate.prefiltered?.kind === "aura-prefiltered-environment";
}

export const prefilteredEnvBuilders = {
  /**
   * A PMREM generator (three's `PMREMGenerator`): prefilter an equirectangular
   * image, a cube map or a rendered scene into an environment whose mips hold
   * one roughness each. Sources may be plain float data, or a `texture.data` /
   * `texture.cube` handle with `rgba32f` or `rgba16f` texels. Dispose
   * each environment when the scene no longer uses it; dispose the generator
   * when you are done building.
   *
   * @example
   * ```ts
   * import { environments, primitives, material, scene } from "@aura3d/engine";
   *
   * // A 64 x 32 equirect: dim grey with one bright band near the top (a strip light).
   * const width = 64, height = 32;
   * const data = new Float32Array(width * height * 3).fill(0.05);
   * for (let x = 0; x < width; x += 1) data.set([20, 18, 15], (8 * width + x) * 3);
   *
   * const pmrem = environments.pmrem();
   * const studio = pmrem.fromEquirectangular({ width, height, data }, { faceSize: 128 });
   * pmrem.dispose();
   *
   * const showroom = scene()
   *   .add(environments.prefiltered(studio, { intensity: 1.2 }))
   *   .add(primitives.sphere({ material: material.pbr({ color: "#ffffff", metallic: 1, roughness: 0.25 }) }));
   * // ... later, after the scene is unmounted: studio.dispose();
   * ```
   */
  pmrem: (defaults: PmremOptions = {}): AuraPmremGenerator => {
    const generator = createPmremGenerator(defaults);
    return {
      fromEquirectangular: (source: PmremEquirectSource | Texture | TextureCarrier, options?: PmremOptions) => generator.fromEquirectangular(unwrap<PmremEquirectSource>(source), options),
      fromCubemap: (source: PmremCubeSource | Texture | TextureCarrier, options?: PmremOptions) => generator.fromCubemap(unwrap<PmremCubeSource>(source), options),
      get diagnostics() { return generator.diagnostics; },
      warmUpAsync: signal => generator.warmUpAsync(signal),
      fromEquirectangularAsync: (source, options) => generator.fromEquirectangularAsync(unwrap<PmremEquirectSource>(source), options),
      fromCubemapAsync: (source, options) => generator.fromCubemapAsync(unwrap<PmremCubeSource>(source), options),
      fromScene: (renderer, source, options) => generator.fromScene(renderer, source, options),
      fromSceneAsync: (renderer, source, options) => generator.fromSceneAsync(renderer, source, options),
      dispose: () => generator.dispose()
    };
  },

  /**
   * Use a prefiltered environment (from `environments.pmrem()`) as the scene's
   * environment: it lights every PBR material, diffuse and specular, like
   * three's `scene.environment = pmrem.fromEquirectangular(texture).texture`.
   * The background stays off unless `background` is set. The scene never
   * disposes the environment: the caller owns it. Disposing it while a scene
   * still uses it makes that scene fall back to the neutral room on its next
   * frame.
   *
   * @example
   * ```ts
   * import { environments, scene } from "@aura3d/engine";
   * import type { PrefilteredEnvironment } from "@aura3d/engine/renderer";
   *
   * function withEnvironment(captured: PrefilteredEnvironment) {
   *   return scene().add(environments.prefiltered(captured, { specularIntensity: 1.5, background: { blurriness: 0.4 } }));
   * }
   * ```
   */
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
