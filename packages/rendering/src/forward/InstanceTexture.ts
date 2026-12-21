/**
 * Instance data texture for generated programs compiled with `A3D_INSTANCE_TEXTURE` (`program/chunks/instancing.glsl.ts`).
 *
 * WebGL2 and WebGPU expose 16 vertex attributes. Eight-influence skinning (JOINTS_1/WEIGHTS_1 at 8/9), the instance
 * block (matrix 10..13, colour 14) and UV stream 2 (sets 2 and 6, location 13) need 17, so those programs read each
 * instance's four matrix columns and its colour from an RGBA32F texture, five texels per instance laid out linearly
 * row by row, indexed by `gl_InstanceID` / `instance_index`. The forward pass keeps one persistent texture per instanced
 * owner (an {@link InstanceSlotAllocator} slot) and re-uploads it only when the matrices or colours change.
 */

import type { RenderItem } from "../contracts/renderItem";
import type { RenderItemInstanceAttribute } from "../ForwardPass";
import { INSTANCE_TEXTURE_TEXELS_PER_INSTANCE, INSTANCE_TEXTURE_UNIFORM } from "../program/chunks/instancing.glsl";
import type { RenderShaderProgram } from "../RenderDevice";
import { Sampler } from "../Sampler";
import { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";

export { INSTANCE_TEXTURE_TEXELS_PER_INSTANCE, INSTANCE_TEXTURE_UNIFORM };

/** Texture width cap: within WebGL2's minimum MAX_TEXTURE_SIZE (2048) and a whole number of instances per row. */
export const INSTANCE_TEXTURE_MAX_WIDTH = 2000;

const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

export interface InstanceTextureSlot {
  readonly texture: Texture;
  readonly binding: TextureBinding;
  /** CPU copy of the texture content (the texture stores it by reference). */
  readonly data: Float32Array;
  /** Instances the texture holds. */
  readonly capacity: number;
  uploaded: boolean;
}

/** True when `shader` reads its instance block from the instance texture rather than instance-rate attributes. */
export function readsInstanceTexture(shader: RenderShaderProgram): boolean {
  return shader.reflection.uniforms.has(INSTANCE_TEXTURE_UNIFORM);
}

/** Width and height of the texture that holds `capacity` instances. */
export function instanceTextureSize(capacity: number): { readonly width: number; readonly height: number } {
  const texels = Math.max(1, capacity) * INSTANCE_TEXTURE_TEXELS_PER_INSTANCE;
  const width = Math.min(INSTANCE_TEXTURE_MAX_WIDTH, texels);
  return { width, height: Math.ceil(texels / width) };
}

export function createInstanceTextureSlot(capacity: number): InstanceTextureSlot {
  const { width, height } = instanceTextureSize(capacity);
  const data = new Float32Array(width * height * 4);
  const texture = new Texture({
    width, height, format: "rgba32f", colorSpace: "linear", label: `aura3d-instance-texture-${capacity}`,
    data: new Float32Array(data.length), dynamic: true
  });
  const binding = new TextureBinding({ name: INSTANCE_TEXTURE_UNIFORM, texture, sampler: NEAREST, required: true });
  return { texture, binding, data, capacity, uploaded: false };
}

/**
 * Per-instance RGBA: `instanceColors`, else an `a_instanceColor` instance stream of the item (its components, stride,
 * offset and divisor; three components read alpha 1), else undefined (white).
 */
export function instanceTextureColors(item: Pick<RenderItem, "instanceColors" | "instanceAttributes">, count: number): ArrayLike<number> | undefined {
  if (item.instanceColors) return item.instanceColors;
  const stream: RenderItemInstanceAttribute | undefined = item.instanceAttributes?.find((attribute) => attribute.shaderName === "a_instanceColor");
  if (!stream) return undefined;
  const stride = stream.stride ?? stream.components, offset = stream.offset ?? 0, divisor = Math.max(1, stream.divisor ?? 1);
  const out = new Float32Array(count * 4).fill(1);
  for (let instance = 0; instance < count; instance += 1) {
    const base = Math.floor(instance / divisor) * stride + offset;
    for (let c = 0; c < stream.components; c += 1) {
      const value = stream.data[base + c];
      if (value !== undefined) out[instance * 4 + c] = value;
    }
  }
  return out;
}

/**
 * Writes `count` column-major matrices and their colours (white when absent) into the slot, five texels per instance,
 * and uploads the texture when anything changed (or on first use).
 */
export function writeInstanceTexture(slot: InstanceTextureSlot, transforms: ArrayLike<number>, colors: ArrayLike<number> | undefined, count: number): void {
  if (count > slot.capacity) throw new RangeError(`Instance texture holds ${slot.capacity} instances, not ${count}`);
  const data = slot.data;
  let changed = !slot.uploaded;
  for (let instance = 0; instance < count; instance += 1) {
    const base = instance * INSTANCE_TEXTURE_TEXELS_PER_INSTANCE * 4;
    for (let i = 0; i < 16; i += 1) {
      const value = transforms[instance * 16 + i]!;
      if (!Object.is(data[base + i], value)) { data[base + i] = value; changed = true; }
    }
    for (let i = 0; i < 4; i += 1) {
      const value = colors ? colors[instance * 4 + i] ?? 1 : 1;
      if (!Object.is(data[base + 16 + i], value)) { data[base + 16 + i] = value; changed = true; }
    }
  }
  if (changed) {
    slot.texture.update(data);
    slot.uploaded = true;
  }
}
