// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraColor, AuraPrimitiveNode, AuraVec3 } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { primitive, primitives } from "./primitives.js";
import { material } from "./materialTslBridge.js";
import { basicMaterial } from "./material.classic.js";
import { carryMaterialRenderOptions } from "./materialOptionCarrier.js";
import { defineAuraDynamicGeometry } from "../RootGeometry.js";
import { planarGeometry, type AuraPlanarShadowOptions } from "./planarShadow.js";
import {
  shadowsContact,
  type AuraWavefrontContactShadowBuilder,
  type AuraWavefrontContactShadowOptions
} from "../packs/nextGenLighting.js";
import { shadowsAtlas, shadowsRayTraced, shadowsVsm } from "../packs/virtualShadows.js";

/**
 * `material.basic` exactly as the full material surface builds it (nodes/material.ts): the classic basic material with
 * the carried render options. Called directly rather than through the lean `materialTslBridge` proxy, whose stencil /
 * polygon-offset path needs the full surface installed as a side effect that production bundles tree-shake away when
 * an app uses `shadows` without `material` (it then threw "material.basic requires the full @aura3d/engine material
 * surface").
 */
const carriedBasic = (options: Parameters<typeof basicMaterial>[0] & Record<string, unknown>) =>
  carryMaterialRenderOptions("material.basic", options, basicMaterial, { extra: ["depthWrite"] });

/** Add this world-space mesh at the scene root. Each depth-passing fragment claims its stencil bit once per frame. */
function planarShadow(options: AuraPlanarShadowOptions): AuraNodeBuilder<AuraPrimitiveNode> {
  const bit = options.stencilBit ?? 0x80;
  if (!Number.isInteger(bit) || bit < 1 || bit > 128 || (bit & (bit - 1)) !== 0) {
    throw new RangeError("shadows.planar: stencilBit must select one of eight bits");
  }
  return primitive("custom", {
    name: options.name ?? "planar shadow",
    geometry: defineAuraDynamicGeometry(planarGeometry(options)),
    castShadow: false, receiveShadow: false, renderOrder: options.renderOrder,
    material: carriedBasic({
      color: options.color ?? "#000000", opacity: options.opacity ?? 0.35, transparent: true,
      side: "double", forceSinglePass: true, depthTest: true, depthWrite: false,
      polygonOffset: { factor: -1, units: -1 },
      stencil: { func: "not-equal", ref: bit, funcMask: bit, writeMask: bit, zPass: "replace" }
    })
  });
}

export interface AuraLegacyContactShadowOptions {
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly footprint?: readonly [number, number];
  readonly opacity?: number;
  readonly color?: AuraColor;
}

function legacyFootprintContactShadow(options: AuraLegacyContactShadowOptions = {}): AuraNodeBuilder<AuraPrimitiveNode> {
  const footprint = options.footprint ?? [1.2, 0.72];
  const pos = options.position ?? ([0, 0.002, 0] as const);
  return primitives.cylinder({
    name: options.name ?? "soft footprint contact shadow",
    material: material.pbr({
      color: options.color ?? "#02040a",
      roughness: 0.99,
      metallic: 0,
      opacity: Math.min(options.opacity ?? 0.16, 0.18)
    })
  })
    .position(pos[0], Math.min(pos[1], 0.003), pos[2])
    .scale([footprint[0], 0.0015, footprint[1]]);
}

function unifiedContactShadow(
  options: AuraLegacyContactShadowOptions & (
    | { readonly footprint: readonly [number, number] }
    | { readonly position: AuraVec3 }
    | { readonly opacity: number }
    | { readonly color: AuraColor }
  )
): AuraNodeBuilder<AuraPrimitiveNode>;
function unifiedContactShadow(options?: AuraWavefrontContactShadowOptions): AuraWavefrontContactShadowBuilder;
function unifiedContactShadow(
  options: AuraLegacyContactShadowOptions | AuraWavefrontContactShadowOptions = {}
): AuraNodeBuilder<AuraPrimitiveNode> | AuraWavefrontContactShadowBuilder {
  if (
    "footprint" in options ||
    "position" in options ||
    "opacity" in options ||
    "color" in options
  ) {
    return legacyFootprintContactShadow(options as AuraLegacyContactShadowOptions);
  }
  return shadowsContact(options as AuraWavefrontContactShadowOptions);
}

export const shadows = {
  planar: planarShadow,
  planarGeometry,
  /**
   * Aura3D 6.4.2 — Wavefront screen-space contact shadows (+ umbra-safe mask & PCSS `onPlane`).
   * Legacy footprint blob options (`footprint`, `position`, `opacity`, `color`) continue to return
   * the deprecated cylinder footprint node for backward compatibility with PRD-02 callers.
   */
  contact: unifiedContactShadow,
  /**
   * Virtual shadow maps for the sun: a page-snapped camera clipmap rendered page by page where receivers need it.
   * Each moving caster redraws only the pages it touches, once per level, and the coarse levels refresh moving casters
   * every few frames. Add the builder itself to the scene or to a running app (`app.nodes.add`); its `postPass` only
   * copies the frame. `enabled: false` keeps the node and uses the cascades.
   */
  vsm: shadowsVsm,
  /** Local-light (spot, point, rect) shadow atlas budget and tile sizes; over-budget lights are reported. */
  atlas: shadowsAtlas,
  /** Ray-traced sun shadows: per-pixel rays against a BVH of the scene's triangles, on WebGL2 and WebGPU. */
  rayTraced: shadowsRayTraced,
  /** Blob footprint shadow — the PRD-02 name for `contact` (C-10). */
  blobShadow: (options: {
    readonly name?: string;
    readonly position?: AuraVec3;
    readonly footprint?: readonly [number, number];
    readonly opacity?: number;
    readonly color?: AuraColor;
  } = {}): AuraNodeBuilder<AuraPrimitiveNode> => {
    const footprint = options.footprint ?? [1.2, 0.72];
    const pos = options.position ?? ([0, 0.002, 0] as const);
    return primitives.cylinder({
      name: options.name ?? "soft footprint blob shadow",
      material: material.pbr({
        color: options.color ?? "#02040a",
        roughness: 0.99,
        metallic: 0,
        opacity: Math.min(options.opacity ?? 0.16, 0.18)
      })
    })
      .position(pos[0], Math.min(pos[1], 0.003), pos[2])
      .scale([footprint[0], 0.0015, footprint[1]]);
  }
} as const;

