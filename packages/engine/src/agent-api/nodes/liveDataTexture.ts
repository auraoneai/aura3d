// Light-weight live RGBA8 data texture handle for effect builders.
//
// `texture.data(...)` (nodes/texture.ts) pulls the asset loaders into the bundle; the effect packs only need a CPU
// RGBA8 texture they rewrite every frame (pixel-VFX sheets, audio spectra). This builds the same `AuraTextureRef`
// shape, registered in the texture backing registry so custom materials, post passes and the particle pass all
// resolve it to the device texture.

import { Texture } from "@aura3d/rendering";
import { textureHandleBackings } from "../materials/textureBacking.js";
import type { AuraTextureRef } from "./types.js";

let sequence = 0;

/** A live texture ref whose pixels the owner rewrites with `write(data)` (re-uploaded on the next bind). */
export interface AuraLiveDataTexture extends AuraTextureRef {
  /** The backing device texture (read by the particle pass). */
  readonly texture: Texture;
  /** Replace the whole RGBA8 image (`width * height * 4` bytes) and mark it for upload. */
  write(data: Uint8Array | Uint8ClampedArray): void;
}

/**
 * Create a live RGBA8 data texture. Row 0 of `data` is the bottom row in UV space (v = 0), the engine's raw-data
 * convention (`flipY` false). `filter: "nearest"` samples texels crisply (pixel art, 1D lookup tables).
 */
export function createLiveDataTexture(options: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly colorSpace: "srgb" | "linear";
  readonly filter?: "linear" | "nearest";
  readonly label: string;
}): AuraLiveDataTexture {
  const bytes = new Uint8Array(options.width * options.height * 4);
  bytes.set(options.data.subarray(0, bytes.length));
  const backing = new Texture({
    width: options.width,
    height: options.height,
    data: bytes,
    colorSpace: options.colorSpace,
    flipY: false,
    generateMipmaps: false,
    dynamic: true,
    copyCpuData: false,
    label: options.label
  });
  const nearest = options.filter === "nearest";
  sequence += 1;
  const ref: AuraLiveDataTexture = {
    kind: "aura-texture-ref",
    id: `live-data-texture-${sequence}`,
    texture: backing,
    wrapS: "clamp",
    wrapT: "clamp",
    repeat: [1, 1],
    offset: [0, 0],
    rotation: 0,
    center: [0, 0],
    anisotropy: 1,
    minFilter: nearest ? "nearest" : "linear",
    magFilter: nearest ? "nearest" : "linear",
    generateMipmaps: false,
    colorSpace: options.colorSpace,
    flipY: false,
    get needsUpdate() { return backing.needsUpdate; },
    set needsUpdate(value: boolean) { backing.needsUpdate = value; },
    write(data) {
      bytes.set(data.subarray(0, bytes.length));
      backing.update(bytes);
    },
    dispose() { backing.dispose(); }
  };
  textureHandleBackings.set(ref, backing);
  return ref;
}

/** Copy an image-order RGBA8 buffer (row 0 = top) into raw-data order (row 0 = bottom). */
export function flipRowsRgba8(src: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const row = width * 4;
  for (let y = 0; y < height; y += 1) out.set(src.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return out;
}
