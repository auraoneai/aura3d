// r187 parity (Stream E): three's ColorEnvironment, DebugEnvironment and GroundedSkybox as environment builders.
// This module lives beside nodes/, not inside it, because it calls the renderer's PMREM generator.

import { createPmremGenerator, type PmremCubeSource, type PrefilteredEnvironment } from "@aura3d/rendering";
import { prefilteredEnvBuilders } from "./environmentsPrefiltered.js";
import { colorToLinearRgb } from "./colorUtils.js";
import { geometry } from "./nodes/geometry.js";
import { material } from "./nodes/material.js";
import type { AuraNodeBuilder } from "./nodes/builder.js";
import type { AuraColor, AuraEnvironmentNode, AuraPrimitiveNode, AuraVec3 } from "./nodes/types.js";
import type { AuraEnvironmentBackgroundOptions } from "./nodes/environments.js";
import type { AuraClassicTexture } from "./nodes/material.classic.js";

/** Options of `environments.color(...)`. */
export interface AuraColorEnvironmentOptions {
  /** Radiance colour, read as sRGB and converted to linear RGB. Default `"#ffffff"`. */
  readonly color?: AuraColor;
  /** Exposure in stops: the radiance is `color * 2^exposure`. Default 0. */
  readonly exposure?: number;
  /** Show the colour as the background too. Default `false`: lighting only. */
  readonly background?: boolean | AuraEnvironmentBackgroundOptions;
  readonly name?: string;
}

/** Options of `environments.debug(...)`. */
export interface AuraDebugEnvironmentOptions {
  /** Show the axis panels as the background. Default `true`. */
  readonly background?: boolean | AuraEnvironmentBackgroundOptions;
  readonly name?: string;
}

/** Options of `environments.grounded(...)`. */
export interface AuraGroundedSkyboxOptions {
  /** Equirectangular image (sRGB colour map): u follows `atan2(z, x)`, v runs from +Y (top row) to -Y. */
  readonly map: AuraClassicTexture;
  /** Height of the camera that captured the image above the floor. Default 15. */
  readonly height?: number;
  /** Radius of the dome; the projected floor reaches `radius` from the origin. Default 100. */
  readonly radius?: number;
  /** Floor point under the capture camera. Default `[0, 0, 0]`. */
  readonly origin?: AuraVec3;
  /** Rows of the dome; it has twice as many columns. Default 128, range 8 to 512. */
  readonly resolution?: number;
  /** Radians about +Y, the same turn as an environment's `rotation`. Default 0. */
  readonly rotation?: number;
  readonly name?: string;
}

/** Signed-axis panel colours of `environments.debug()` in face order +X, -X, +Y, -Y, +Z, -Z (linear RGB). */
export const DEBUG_ENVIRONMENT_AXIS_COLORS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [0, 0, 1], [1, 1, 0]
];
/** Linear radiance of the neutral reference patches in each corner of a debug face. */
export const DEBUG_ENVIRONMENT_NEUTRAL = 0.18;

const SOURCE_FACE = 32;
const colorCache = new Map<string, PrefilteredEnvironment>();
let debugCache: PrefilteredEnvironment | undefined;

function invalid(builder: string, message: string): never {
  throw new RangeError(`${builder}: ${message}`);
}

function prefilter(cube: PmremCubeSource): PrefilteredEnvironment {
  const generator = createPmremGenerator({ faceSize: 64 });
  try {
    return generator.fromCubemap(cube);
  } finally {
    generator.dispose();
  }
}

function constantCube(rgb: readonly [number, number, number]): PmremCubeSource {
  const face = new Float32Array(SOURCE_FACE * SOURCE_FACE * 4);
  for (let i = 0; i < face.length; i += 4) face.set([rgb[0], rgb[1], rgb[2], 1], i);
  return { faceSize: SOURCE_FACE, faces: Array.from({ length: 6 }, () => face.slice()) };
}

function debugCube(): PmremCubeSource {
  const patch = SOURCE_FACE / 4;
  const faces = DEBUG_ENVIRONMENT_AXIS_COLORS.map((rgb) => {
    const face = new Float32Array(SOURCE_FACE * SOURCE_FACE * 4);
    for (let y = 0; y < SOURCE_FACE; y += 1) {
      for (let x = 0; x < SOURCE_FACE; x += 1) {
        const corner = (x < patch || x >= SOURCE_FACE - patch) && (y < patch || y >= SOURCE_FACE - patch);
        const value = corner ? [DEBUG_ENVIRONMENT_NEUTRAL, DEBUG_ENVIRONMENT_NEUTRAL, DEBUG_ENVIRONMENT_NEUTRAL] : rgb;
        face.set([value[0]!, value[1]!, value[2]!, 1], (y * SOURCE_FACE + x) * 4);
      }
    }
    return face;
  });
  return { faceSize: SOURCE_FACE, faces };
}

/** Equirect direction for (u, v), matching the background pass: `u = atan2(z, x) / 2π + 0.5`, `v = acos(y) / π`. */
function equirectDirection(u: number, v: number, rotation: number): [number, number, number] {
  const theta = v * Math.PI;
  const phi = (u - 0.5) * 2 * Math.PI - rotation;
  const s = Math.sin(theta);
  return [s * Math.cos(phi), Math.cos(theta), s * Math.sin(phi)];
}

/**
 * Dome positions, uvs and inward-facing indices of a grounded skybox: three's GroundedSkybox vertex warp, which
 * flattens the lower hemisphere onto the floor plane `height` below the capture point while keeping each vertex's
 * direction (and so its equirect uv).
 */
export function groundedSkyboxGeometry(options: Omit<AuraGroundedSkyboxOptions, "map" | "name"> = {}): {
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
} {
  const height = options.height ?? 15;
  const radius = options.radius ?? 100;
  const rows = options.resolution ?? 128;
  const rotation = options.rotation ?? 0;
  const origin = options.origin ?? [0, 0, 0];
  if (!(Number.isFinite(height) && height > 0)) invalid("environments.grounded", `height must be a positive number, got ${String(height)}`);
  if (!(Number.isFinite(radius) && radius > height)) invalid("environments.grounded", `radius must be a number greater than height, got ${String(radius)}`);
  if (!Number.isInteger(rows) || rows < 8 || rows > 512) invalid("environments.grounded", `resolution must be an integer from 8 to 512, got ${String(rows)}`);
  if (!Number.isFinite(rotation)) invalid("environments.grounded", "rotation must be finite");
  if (!origin.every(Number.isFinite)) invalid("environments.grounded", "origin must be three finite numbers");
  const columns = rows * 2;
  const positions = new Float32Array((rows + 1) * (columns + 1) * 3);
  const uvs = new Float32Array((rows + 1) * (columns + 1) * 2);
  const y1 = -height * 1.5;
  for (let iy = 0; iy <= rows; iy += 1) {
    for (let ix = 0; ix <= columns; ix += 1) {
      const u = ix / columns;
      const v = iy / rows;
      const direction = equirectDirection(u, v, rotation);
      let x = direction[0] * radius;
      let y = direction[1] * radius;
      let z = direction[2] * radius;
      if (y < 0) {
        const f = y < y1 ? -height / y : 1 - (y * y) / (3 * y1 * y1);
        x *= f; y *= f; z *= f;
      }
      const index = iy * (columns + 1) + ix;
      positions.set([x + origin[0], y + height + origin[1], z + origin[2]], index * 3);
      uvs.set([u, v], index * 2);
    }
  }
  const indices: number[] = [];
  const at = (index: number): [number, number, number] => [positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!];
  const center: AuraVec3 = [origin[0], origin[1] + height, origin[2]];
  const push = (a: number, b: number, c: number): void => {
    const pa = at(a), pb = at(b), pc = at(c);
    const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    const toCenter = [center[0] - pa[0], center[1] - pa[1], center[2] - pa[2]];
    const facing = n[0]! * toCenter[0]! + n[1]! * toCenter[1]! + n[2]! * toCenter[2]!;
    if (Math.hypot(n[0]!, n[1]!, n[2]!) <= 1e-12) return;
    if (facing > 0) indices.push(a, b, c); else indices.push(a, c, b);
  };
  for (let iy = 0; iy < rows; iy += 1) {
    for (let ix = 0; ix < columns; ix += 1) {
      const a = iy * (columns + 1) + ix;
      const b = a + columns + 1;
      push(a, b, a + 1);
      push(a + 1, b, b + 1);
    }
  }
  return { positions, uvs, indices: Uint32Array.from(indices) };
}

export const r187EnvBuilders = {
  /**
   * A uniform environment of one colour (three's `ColorEnvironment`): every direction has the same radiance, so
   * diffuse and specular lighting carry the colour unchanged at every roughness. The background stays off unless
   * `background` is set. Environments are cached per colour and exposure and live for the page.
   *
   * @example
   * ```ts
   * import { environments, material, primitives, scene } from "@aura3d/engine";
   *
   * scene()
   *   .add(environments.color({ color: "#ff3020", exposure: 0 }))
   *   .add(primitives.sphere({ material: material.pbr({ color: "#ffffff", metallic: 1, roughness: 0.5 }) }));
   * ```
   */
  color: (options: AuraColorEnvironmentOptions = {}): AuraNodeBuilder<AuraEnvironmentNode> => {
    const exposure = options.exposure ?? 0;
    if (!Number.isFinite(exposure)) invalid("environments.color", "exposure must be finite");
    const linear = colorToLinearRgb(options.color ?? "#ffffff");
    const scale = 2 ** exposure;
    const rgb: [number, number, number] = [linear[0] * scale, linear[1] * scale, linear[2] * scale];
    const key = rgb.join(",");
    let environment = colorCache.get(key);
    if (!environment) {
      environment = prefilter(constantCube(rgb));
      colorCache.set(key, environment);
    }
    return prefilteredEnvBuilders.prefiltered(environment, {
      name: options.name ?? "color environment",
      background: options.background ?? false
    });
  },

  /**
   * An axis-coded development environment (three's `DebugEnvironment`): each cube face is one flat colour,
   * +X red, -X cyan, +Y green, -Y magenta, +Z blue, -Z yellow, with neutral 18% grey patches in its corners. Use
   * it to check face order, handedness and reflection direction; it is not a look.
   *
   * @example
   * ```ts
   * import { environments, material, primitives, scene } from "@aura3d/engine";
   *
   * scene()
   *   .add(environments.debug())
   *   .add(primitives.sphere({ material: material.pbr({ metallic: 1, roughness: 0 }) }));
   * ```
   */
  debug: (options: AuraDebugEnvironmentOptions = {}): AuraNodeBuilder<AuraEnvironmentNode> => {
    debugCache ??= prefilter(debugCube());
    return prefilteredEnvBuilders.prefiltered(debugCache, {
      name: options.name ?? "debug environment",
      background: options.background ?? true
    });
  },

  /**
   * A ground-projected skybox (three's `GroundedSkybox`): a dome textured with an equirectangular image whose lower
   * half is flattened onto the floor, so objects stand on the photographed ground instead of floating in it. Place
   * scene content on the floor at `origin`. The dome is unlit and drawn without depth writes; keep the camera's far
   * plane beyond `radius`. Directions above the horizon keep the plain sky lookup.
   *
   * @example
   * ```ts
   * import { assets, environments, scene } from "@aura3d/engine";
   *
   * scene().add(environments.grounded({ map: assets.parkingLot, height: 15, radius: 100 }));
   * ```
   */
  grounded: (options: AuraGroundedSkyboxOptions): AuraNodeBuilder<AuraPrimitiveNode> => {
    if (!options || typeof options !== "object" || !options.map) invalid("environments.grounded", "map is required");
    const dome = groundedSkyboxGeometry(options);
    return geometry.custom({
      kind: "aura-custom-geometry",
      positions: dome.positions,
      uvs: dome.uvs,
      indices: dome.indices
    }, {
      name: options.name ?? "grounded skybox",
      castShadow: false,
      receiveShadow: false,
      material: material.basic({ map: options.map, depthWrite: false })
    });
  }
} as const;
