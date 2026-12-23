import {
  buildVolumetricFireState,
  VOLUMETRIC_FIRE_SHADER_SOURCES,
  type VolumetricFireKind,
  type VolumetricFireOptions
} from "@aura3d/rendering";
import type {
  AuraColor,
  AuraCustomMaterialSpec,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraVec3
} from "../nodes/types.js";
import type { AuraNodeBuilder } from "../nodes/builder.js";
import { group } from "../nodes/groups.js";
import { lights } from "../nodes/lights.js";
import { primitives } from "../nodes/primitives.js";
import { auraColorToHex } from "../color.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";

export type AuraVolumetricFireKind = VolumetricFireKind;

export interface AuraVolumetricFireOptions {
  /** Optional node name (defaults to `"<kind> volumetric fire"`). */
  readonly name?: string;
  /** Fire archetype preset (default `"campfire"`). */
  readonly kind?: AuraVolumetricFireKind;
  /** World base position of the fire (default `[0, 0, 0]`). */
  readonly position?: AuraVec3;
  /** Uniform scale multiplier applied on top of the preset's physical size (default `1`). */
  readonly scale?: number;
  /** Burn strength from `0.2` (smoldering) to `2.2` (roaring), default `1`. */
  readonly intensity?: number;
  /** Wind speed scalar along `+X`, or `[wx, wz]` / `[wx, wy, wz]` vector (default `0`). */
  readonly wind?: VolumetricFireOptions["wind"];
  /** Optional flame colour override; omit for physical blackbody HDR flame / blue jet. */
  readonly color?: AuraColor;
  /** Attach a synchronized warm point light inside the returned fire group (default `true`). */
  readonly light?: boolean;
  /** Smoke plume multiplier in `[0, 2]` (default `1`). */
  readonly smoke?: number;
  /** Animation speed multiplier (default `1`). */
  readonly speed?: number;
  /** Loop phase offset in `[0, 1)`; defaults to a deterministic position hash so neighbouring fires do not sync. */
  readonly phase?: number;
  /** Override the attached point light's candela intensity. */
  readonly lightIntensity?: number;
  /** Override the attached point light's attenuation reach in metres. */
  readonly lightDistance?: number;
  /** Cast shadows from the attached point light (default `false`). */
  readonly shadow?: boolean;
}

function deterministicPhase(position: AuraVec3 | undefined): number {
  if (!position) return 0;
  const raw = Math.abs(position[0] * 0.381966011 + position[1] * 0.161803399 + position[2] * 0.271828183);
  return raw - Math.floor(raw);
}

/**
 * Builds the dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) premultiplied volumetric raymarched
 * fire material adapted from MIT `patch/fire` (zero textures, zero external assets).
 */
export function createVolumetricFireMaterial(options: AuraVolumetricFireOptions = {}): {
  readonly material: AuraMaterialSpec;
  readonly state: ReturnType<typeof buildVolumetricFireState>;
  readonly lightColor: string;
} {
  const owner = "effects.fire";
  let tintRgb: readonly [number, number, number] | undefined;
  let tintMix = 0;
  let customHex: string | undefined;
  if (options.color !== undefined) {
    customHex = auraColorToHex(options.color, `${owner}({ color })`);
    const [r, g, b] = parsePureAuraColorLinear(options.color);
    tintRgb = [r, g, b];
    tintMix = 0.85;
  }

  const state = buildVolumetricFireState({
    kind: options.kind,
    scale: options.scale,
    intensity: options.intensity,
    wind: options.wind,
    smoke: options.smoke,
    speed: options.speed,
    phase: options.phase ?? deterministicPhase(options.position),
    tintRgb,
    tintMix
  });

  const u = state.uniforms;
  const custom: AuraCustomMaterialSpec = {
    glsl: {
      vertex: VOLUMETRIC_FIRE_SHADER_SOURCES.glsl.vertex,
      fragment: VOLUMETRIC_FIRE_SHADER_SOURCES.glsl.fragment
    },
    wgsl: {
      vertex: VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.vertex,
      fragment: VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.fragment
    },
    uniforms: {
      fireA: { type: "vec4", value: [...u.fireA] },
      fireB: { type: "vec4", value: [...u.fireB] },
      fireBound: { type: "vec3", value: [...u.fireBound] },
      fireC: { type: "vec4", value: [...u.fireC] },
      fireD: { type: "vec4", value: [...u.fireD] },
      fireE: { type: "vec4", value: [...u.fireE] },
      fireMeta: { type: "vec4", value: [...u.fireMeta] },
      fireH: { type: "vec4", value: [...u.fireH] },
      fireTint: { type: "vec4", value: [...u.fireTint] }
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: "front",
    blending: "custom",
    blendEquation: {
      equation: "add",
      src: "one",
      dst: "one-minus-src-alpha",
      equationAlpha: "add",
      srcAlpha: "one",
      dstAlpha: "one-minus-src-alpha"
    },
    fog: false,
    castShadow: false
  };
  assertPureCustomMaterialSpec(custom, owner);
  return {
    material: { kind: "custom", custom },
    state,
    lightColor: customHex ?? state.bounds.defaultLightColor
  };
}

/**
 * `effects.fire(options)`: zero-asset 3D volumetric raymarched flame & smoke effect (MIT `patch/fire`),
 * running natively on both WebGL2 (GLSL ES 3.00) and WebGPU (WGSL). Returns a group node positioned
 * at the flame's base containing the bounding volume mesh and an optional warm point light.
 */
export function createVolumetricFireNode(options: AuraVolumetricFireOptions = {}): AuraNodeBuilder<AuraGroupNode> {
  const { material, state, lightColor } = createVolumetricFireMaterial(options);
  const name = options.name ?? `${state.kind} volumetric fire`;
  const { cylinderOffset, cylinderSize, lightOffset, lightIntensity, lightDistance } = state.bounds;

  const volume = primitives.cylinder({
    name: `${name} volume`,
    position: [...cylinderOffset],
    size: [...cylinderSize],
    params: { radialSegments: 24, heightSegments: 1, openEnded: false },
    castShadow: false,
    receiveShadow: false,
    material
  });

  const children = [volume] as Array<AuraNodeBuilder<AuraGroupNode["children"][number]>>;
  if (options.light !== false) {
    const intensity = options.lightIntensity ?? lightIntensity;
    if (typeof intensity !== "number" || !Number.isFinite(intensity) || intensity < 0) {
      throw new RangeError("effects.fire: lightIntensity must be a non-negative finite number.");
    }
    const distance = options.lightDistance ?? lightDistance;
    if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0) {
      throw new RangeError("effects.fire: lightDistance must be a non-negative finite number.");
    }
    children.push(
      lights.point({
        name: `${name} light`,
        position: [...lightOffset],
        color: lightColor,
        intensity,
        distance,
        decay: 2,
        shadow: options.shadow ?? false
      })
    );
  }

  return group(name, children, {
    ...(options.position !== undefined ? { position: [...options.position] as AuraVec3 } : {}),
    userData: {
      auraVolumetricFire: {
        kind: state.kind,
        phase: state.uniforms.fireMeta[1],
        speed: state.uniforms.fireMeta[2],
        worldSize: state.bounds.worldSize,
        hasLight: options.light !== false
      }
    }
  });
}
