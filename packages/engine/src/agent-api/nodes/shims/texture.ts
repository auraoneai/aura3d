import { texture as _texture, TextureHandle as _TextureHandle } from "../texture.js";

export type TextureHandle = _TextureHandle;
export const texture: typeof _texture = _texture;
export const TextureHandle: typeof _TextureHandle = _TextureHandle;
