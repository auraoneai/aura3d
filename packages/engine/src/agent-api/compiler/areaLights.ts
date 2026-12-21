/**
 * `lights.area({ shape, textured, anisotropic })` → collected-light fields (`CollectedLight.areaShape`, `anisotropy`,
 * `areaTexture`). The renderer integrates the shapes and the texture (`@aura3d/rendering` lighting/AreaLightShapes.ts).
 */
import type { CollectedLight, Texture } from "@aura3d/rendering";
import type { AuraLightNode, AuraTextureRef, AuraVec3 } from "../nodes/types.js";
import { auraTextureRefTexture } from "../materials/textureBacking.js";
import { normalize3 } from "../sceneMath.js";

type AreaShape = NonNullable<CollectedLight["areaShape"]>;
type AreaTexture = NonNullable<CollectedLight["areaTexture"]>;

const SHAPES: ReadonlySet<string> = new Set(["rect", "disc", "sphere", "tube"]);

/** The authored area shape of a rect light node, `undefined` for a plain rect. Throws on an unknown shape. */
export function authoredAreaShape(node: AuraLightNode): AreaShape | undefined {
  const shape = node.areaShape;
  if (shape === undefined || shape === "rect") return undefined;
  if (!SHAPES.has(shape)) throw new RangeError(`AREA_LIGHT_SHAPE_INVALID: lights.area shape must be rect | disc | sphere | tube, got ${String(shape)}`);
  return shape;
}

/** Authored anisotropy in [-0.95, 0.95]; `undefined` when isotropic. */
export function authoredAreaAnisotropy(node: AuraLightNode): number | undefined {
  const value = node.anisotropy;
  if (value === undefined || value === 0) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < -0.95 || value > 0.95) {
    throw new RangeError(`AREA_LIGHT_ANISOTROPY_INVALID: lights.area anisotropy must be finite in [-0.95, 0.95], got ${String(value)}`);
  }
  return value;
}

/**
 * The explicit emitter frame of a `lights.area` node (`areaRight`): right along the authored axis (the tube axis),
 * up = direction x right. `undefined` without one or when a rotation drives the frame.
 */
export function authoredAreaBasis(node: AuraLightNode, direction: AuraVec3): { readonly right: AuraVec3; readonly up: AuraVec3 } | undefined {
  const right = node.areaRight;
  if (!right || node.rotation || node.quaternion) return undefined;
  const d = normalize3(direction);
  const dot = right[0] * d[0] + right[1] * d[1] + right[2] * d[2];
  const projected = normalize3([right[0] - d[0] * dot, right[1] - d[1] * dot, right[2] - d[2] * dot]);
  if (!projected.every(Number.isFinite) || Math.hypot(...projected) < 0.5) return undefined;
  const up = normalize3([d[1] * projected[2] - d[2] * projected[1], d[2] * projected[0] - d[0] * projected[2], d[0] * projected[1] - d[1] * projected[0]]);
  return { right: projected, up };
}

const srgbToLinear = (value: number): number => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);

function cpuPixels(texture: Texture): ArrayLike<number> | undefined {
  const data = texture.getMipLevel?.(0)?.data ?? texture.data;
  if ((data instanceof Uint8Array || data instanceof Uint8ClampedArray) && texture.format === "rgba8" && data.length >= texture.width * texture.height * 4) return data;
  return undefined;
}

function imagePixels(texture: Texture): ArrayLike<number> | undefined {
  const source = texture.source as CanvasImageSource | undefined;
  if (!source || typeof OffscreenCanvas === "undefined") return undefined;
  try {
    const size = 16;
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.drawImage(source, 0, 0, size, size);
    return context.getImageData(0, 0, size, size).data;
  } catch {
    return undefined;
  }
}

/** Linear-RGB mean of an rgba8 texture (sRGB storage decoded); white while the pixels are not readable yet. */
export function textureAverageLinearColor(texture: Texture): readonly [number, number, number] | undefined {
  const pixels = cpuPixels(texture) ?? imagePixels(texture);
  if (!pixels || pixels.length < 4) return undefined;
  const srgb = texture.colorSpace !== "linear";
  let r = 0, g = 0, b = 0;
  const count = Math.floor(pixels.length / 4);
  const stride = Math.max(1, Math.floor(count / 4096));
  let samples = 0;
  for (let index = 0; index < count; index += stride) {
    const o = index * 4;
    const decode = (byte: number) => srgb ? srgbToLinear(byte / 255) : byte / 255;
    r += decode(pixels[o]!); g += decode(pixels[o + 1]!); b += decode(pixels[o + 2]!);
    samples += 1;
  }
  return [r / samples, g / samples, b / samples];
}

/**
 * The collected emission texture of a textured `lights.area` node. The texture handle must be live
 * (`texture.load()` / `texture.data()` / `texture.canvas()`); a handle without a backing texture throws, so a
 * textured light never silently renders untextured. `averageColor` is read lazily from the pixels (white until they
 * are readable) and is only used when this light cannot take the frame's texture slot.
 */
export function authoredAreaTexture(node: AuraLightNode): AreaTexture | undefined {
  const ref = node.areaTexture;
  if (ref === undefined) return undefined;
  const texture = auraTextureRefTexture(ref as AuraTextureRef);
  if (!texture) {
    throw new RangeError(`AREA_LIGHT_TEXTURE_UNAVAILABLE: lights.area textured needs a live texture handle (texture.load / texture.data / texture.canvas); "${(ref as { id?: string }).id ?? "texture"}" has no backing texture`);
  }
  let cached: readonly [number, number, number] | undefined;
  return {
    texture,
    get averageColor(): readonly [number, number, number] {
      cached ??= textureAverageLinearColor(texture);
      return cached ?? [1, 1, 1];
    }
  };
}
