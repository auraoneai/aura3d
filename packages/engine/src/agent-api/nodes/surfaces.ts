/**
 * threejs-parity L7/AD-15: `surfaces.mirror` — three's `Reflector` — and
 * `surfaces.glass` — three's `Refractor`.
 *
 * Emits an additive `"surface"` scene node (same builder-cast pattern as
 * `probes.ts`). The production runtime captures the scene through the mirror
 * camera into a renderer-owned target (`PlanarReflectionCapture`, oblique
 * near-plane clip) and submits a reflector item sampling that texture.
 *
 * Mirrors default to XZ and panes to XY before node transforms.
 */

import type { AuraColor, AuraSceneNode, AuraTransformSpec, AuraVec3 } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import {
  generateRunoffWeatheringAtlas,
  interiorWindow,
  prismLens,
  weatheredFacade,
  wetCarPaint,
  wetPavement,
  wiperGlass
} from "../packs/wetUrbanMaterials.js";

interface PaneOptions extends Pick<AuraTransformSpec, "rotation" | "scale" | "pivot" | "rotationOrder" | "quaternion"> {
  /** Local plane through the node origin. Up is projected onto this plane. */
  readonly plane?: { readonly normal: AuraVec3; readonly up?: AuraVec3 };
  /** Triangle list in normalized pane coordinates [0,1]². Defaults to a rectangle. */
  readonly geometry?: readonly (readonly [number, number])[];
}

function paneFields({ plane, geometry, rotation, scale, pivot, rotationOrder, quaternion }: PaneOptions): PaneOptions {
  if (geometry && (geometry.length < 3 || geometry.length % 3 !== 0
    || geometry.some(p => p.length !== 2 || p.some(v => !Number.isFinite(v) || v < 0 || v > 1)))) {
    throw new RangeError("Surface geometry requires normalized triangle coordinates.");
  }
  return {
    ...(plane && { plane }), ...(geometry && { geometry }), ...(rotation && { rotation }),
    ...(scale !== undefined && { scale }), ...(pivot && { pivot }), ...(rotationOrder && { rotationOrder }),
    ...(quaternion && { quaternion })
  };
}

export interface AuraMirrorOptions extends PaneOptions {
  readonly name?: string;
  /** Mirror surface size `[width, depth]` in world units (default [4, 4]). */
  readonly size?: readonly [number, number];
  /** Mirror capture resolution in pixels (default 256). */
  readonly resolution?: number;
  /** Reflector tint multiplied over the captured texture (default white). */
  readonly tint?: AuraColor;
  /** Mirror plane center. */
  readonly position?: AuraVec3;
  readonly runtime?: import("./types.js").AuraRuntimeNodeSpec;
}

export interface AuraMirrorSurfaceNode extends AuraTransformSpec, PaneOptions {
  readonly kind: "surface";
  readonly surface: "mirror";
  readonly name?: string;
  /** Mirror extent `[width, depth]` — note: 2 elements, not a bounds vec3. */
  readonly size: readonly [number, number];
  readonly resolution: number;
  readonly tint?: AuraColor;
  readonly runtime?: import("./types.js").AuraRuntimeNodeSpec;
}

export interface AuraGlassOptions extends PaneOptions {
  readonly name?: string;
  /** Pane size `[width, height]` in world units (default [3, 2]); the pane lies in the XY plane. */
  readonly size?: readonly [number, number];
  /** Pane centre. */
  readonly position?: AuraVec3;
  /** Background capture resolution in pixels (default 128). */
  readonly resolution?: number;
  /** Glass thickness in world units; drives Beer-Lambert transmittance (default 0.05). */
  readonly thickness?: number;
  /** 0..1 roughness; drives the blur of the refracted background (default 0.1). */
  readonly roughness?: number;
  /** Absorption coefficient per unit thickness (default 0.35). */
  readonly absorption?: number;
  /** Tint multiplied over the refracted background (default white). */
  readonly tint?: AuraColor;
  readonly runtime?: import("./types.js").AuraRuntimeNodeSpec;
}

export interface AuraGlassSurfaceNode extends AuraTransformSpec, PaneOptions {
  readonly kind: "surface";
  readonly surface: "glass";
  readonly name?: string;
  /** Pane extent `[width, height]` in the XY plane. */
  readonly size: readonly [number, number];
  readonly resolution: number;
  readonly thickness: number;
  readonly roughness: number;
  readonly absorption: number;
  readonly tint?: AuraColor;
  readonly runtime?: import("./types.js").AuraRuntimeNodeSpec;
}

export function isAuraGlassSurfaceNode(node: { readonly kind: string }): node is AuraGlassSurfaceNode & { readonly kind: "surface" } {
  return node.kind === "surface" && (node as { surface?: string }).surface === "glass";
}

const positiveFinite = (value: number, label: string): number => {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`surfaces.glass ${label} must be finite and positive.`);
  return value;
};

export function isAuraMirrorSurfaceNode(node: { readonly kind: string }): node is AuraMirrorSurfaceNode & { readonly kind: "surface" } {
  return node.kind === "surface" && (node as { surface?: string }).surface === "mirror";
}

export const surfaces = {
  /**
   * three's `new Reflector(geometry, { textureWidth, color })` — horizontal
   * mirror at `position[1]` sampling a live planar-reflection render target.
   */
  mirror: (options: AuraMirrorOptions = {}) =>
    new AuraNodeBuilder<AuraSceneNode>({
      ...paneFields(options),
      kind: "surface",
      surface: "mirror",
      name: options.name ?? "mirror",
      position: options.position ?? [0, 0, 0],
      size: options.size ?? [4, 4],
      resolution: options.resolution ?? 256,
      ...(options.tint !== undefined ? { tint: options.tint } : {}),
      ...(options.runtime ? { runtime: options.runtime } : {})
    } as unknown as AuraSceneNode),
  /**
   * three's `new Refractor(geometry, { textureWidth, color })` — a vertical
   * glass pane (XY plane, facing ±Z) that captures its own background every
   * frame: the scene behind the pane is rendered from the viewer through an
   * off-axis frustum fitted to the pane, then tinted by thickness
   * (Beer-Lambert) and blurred by roughness (`GlassRefractionCapture`). No
   * lower-level capture has to be supplied.
   */
  glass: (options: AuraGlassOptions = {}) => {
    const size = options.size ?? [3, 2];
    positiveFinite(size[0], "width");
    positiveFinite(size[1], "height");
    const resolution = options.resolution ?? 128;
    if (!Number.isInteger(resolution) || resolution <= 0) throw new RangeError("surfaces.glass resolution must be a positive integer.");
    const thickness = options.thickness ?? 0.05;
    if (!Number.isFinite(thickness) || thickness < 0) throw new RangeError("surfaces.glass thickness must be finite and non-negative.");
    const roughness = options.roughness ?? 0.1;
    if (!Number.isFinite(roughness) || roughness < 0 || roughness > 1) throw new RangeError("surfaces.glass roughness must be in [0, 1].");
    const absorption = options.absorption ?? 0.35;
    if (!Number.isFinite(absorption) || absorption < 0) throw new RangeError("surfaces.glass absorption must be finite and non-negative.");
    return new AuraNodeBuilder<AuraSceneNode>({
      ...paneFields(options),
      kind: "surface",
      surface: "glass",
      name: options.name ?? "glass",
      position: options.position ?? [0, 1, 0],
      size: [size[0], size[1]],
      resolution,
      thickness,
      roughness,
      absorption,
      ...(options.tint !== undefined ? { tint: options.tint } : {}),
      ...(options.runtime ? { runtime: options.runtime } : {})
    } as unknown as AuraSceneNode);
  },
  /** Wet urban asphalt/cobblestone/flagstone with meniscus puddles & rain ripples (MIT `Edinburgh-Through-the-Lens`). */
  wetPavement,
  /** Wet automotive lacquer with 3D Voronoi F1 coat-normal rain beads & road spray (MIT `Edinburgh-Through-the-Lens`). */
  wetCarPaint,
  /** Dual-arc UV wiper-cleared rainy windscreen glass (MIT `Edinburgh-Through-the-Lens`). */
  wiperGlass,
  /** Optical pingpong prism automotive tail/brake-light lens facets (MIT `Edinburgh-Through-the-Lens`). */
  prismLens,
  /** Gravity-damped architectural runoff weathering (`rust/moss/soot/edgeWear`, MIT `Edinburgh-Through-the-Lens`). */
  weatheredFacade,
  /** Parallax 1.3–2.2 m full-depth backlit sash window with curtains & rain rivulets (MIT `Edinburgh-Through-the-Lens`). */
  interiorWindow,
  /** Deterministic seamless RGBA8 gravity-damped runoff weathering mask generator. */
  generateRunoffWeatheringAtlas
} as const;
