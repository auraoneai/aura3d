import type { Texture } from "../Texture";

// Material-only consumers need to recognize raw textures without loading the
// pixel storage and upload code. Only the module defining Texture installs its
// constructor. Until it loads, no instance of that class can exist.
let textureConstructor: typeof Texture | undefined;

export function registerTextureConstructor(ctor: typeof Texture): void {
  textureConstructor = ctor;
}

export function isTextureInstance(value: unknown): value is Texture {
  return textureConstructor !== undefined && value instanceof textureConstructor;
}
