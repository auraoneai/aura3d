// three.js r187 parity, step s04b: carries the per-material render-state options (`materialRenderOptions.ts`) on the
// material builders that have their own option types.
//
// `material.pbr` and `material.custom` read the options from their spec. The other builders (`toon`, `matcap`,
// `normal`, `depth`, `distance`, `shadow`, `strata`, `caustics`, `lightBeam`, `node`, `basic`, `lambert`, `phong`)
// build a custom-shader spec from options of their own and dropped a render-state option without a word, or, for
// `normal` and `depth`, refused it. Each of them is wrapped with `carryMaterialRenderOptions`: the render-state
// options are taken off the options object, the builder runs on the rest exactly as before, and the options are then
// written onto the spec it returned, where the compiler lowers them (`compiler/materialRenderState.ts`).

import { assertAuraCustomMaterialSpec } from "../compiler/customMaterial.js";
import { lowerMaterialRenderOptions } from "../../contracts/materialRenderState.js";
import type { AuraMaterialRenderOptions } from "./materialRenderOptions.js";
import type { AuraMaterialSpec } from "./types.js";

/**
 * The render-state option names every wrapped builder accepts. `shadowSide` is lowered by the same function as the
 * others (`lowerMaterialRenderOptions`), so it is carried with them.
 */
export const MATERIAL_RENDER_OPTION_KEYS = ["forceSinglePass", "dithering", "toneMapped", "depthTest", "depthFunc", "polygonOffset", "colorWrite", "stencil", "blendEquation", "shadowSide", "wireframe"] as const;

/** One of the render-state option names. */
export type AuraMaterialRenderOptionKey = (typeof MATERIAL_RENDER_OPTION_KEYS)[number];

/**
 * The render-state options a builder with its own option type accepts on top of them, with `depthWrite` and `side`
 * for the builders that did not have them.
 *
 * @example
 * import { material, primitives, scene } from "@aura3d/engine";
 *
 * // A cel-shaded decal that lies in the plane of the wall behind it.
 * const decal = primitives.plane({ material: material.toon({ color: "#f2c14e", polygonOffset: { factor: -2, units: -2 } }) });
 * scene().add(decal);
 */
export interface AuraCarriedMaterialOptions extends AuraMaterialRenderOptions {
  /** `false` leaves the depth buffer untouched (three.js `depthWrite`). Default `true` for an opaque material. */
  readonly depthWrite?: boolean;
  /** Faces to draw (three.js `side`). Default `"front"`. */
  readonly side?: "front" | "back" | "double";
  /** `true` draws the edges of the mesh's triangles as one-pixel lines (three.js `wireframe`). Default `false`. */
  readonly wireframe?: boolean;
}

/** What a wrapped builder carries besides the six render-state options, and what it refuses. */
export interface MaterialOptionCarrierRules {
  /** Further spec fields the builder does not read itself and that are written onto its custom-shader spec. */
  readonly extra?: readonly ("depthWrite" | "side")[];
  /** Options that make no sense for the builder, each with the reason given in the error. */
  readonly rejected?: Readonly<Partial<Record<AuraMaterialRenderOptionKey, string>>>;
}

/**
 * Runs `build` on `options` without the render-state options and writes those onto the spec it returns. With no such
 * option set, `build` receives `options` itself and its result is returned untouched, so a material authored without
 * them is the same spec as before. A refused option throws a `TypeError` that names the builder, the option and the
 * reason.
 */
export function carryMaterialRenderOptions<TOptions extends object>(
  owner: string,
  options: TOptions | undefined,
  build: (options: TOptions | undefined) => AuraMaterialSpec,
  rules: MaterialOptionCarrierRules = {}
): AuraMaterialSpec {
  if (options === undefined || options === null || typeof options !== "object" || Array.isArray(options)) return build(options);
  const source = options as Record<string, unknown>;
  const carried: Record<string, unknown> = {};
  for (const key of [...MATERIAL_RENDER_OPTION_KEYS, ...(rules.extra ?? [])]) {
    if (source[key] !== undefined) carried[key] = source[key];
  }
  if (Object.keys(carried).length === 0) return build(options);
  for (const [key, reason] of Object.entries(rules.rejected ?? {})) {
    if (carried[key] !== undefined) throw new TypeError(`${owner}: ${key} is not supported on this material: ${reason}`);
  }
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) if (!(key in carried)) rest[key] = value;
  const spec = build(rest as TOptions);
  if (spec.kind === "custom" && spec.custom) {
    // Written in place: a graph material is certified by the identity of its custom spec, and none of these fields
    // is part of the certified program.
    Object.assign(spec.custom, carried);
    assertAuraCustomMaterialSpec(spec.custom, owner);
    return spec;
  }
  // Validates the options at the builder, as `material.custom` does.
  lowerMaterialRenderOptions(carried as AuraMaterialRenderOptions, owner);
  if (carried.wireframe !== undefined && typeof carried.wireframe !== "boolean") throw new TypeError(`${owner}: wireframe must be a boolean`);
  return Object.isFrozen(spec) ? Object.freeze({ ...spec, ...carried }) : Object.assign(spec, carried);
}
