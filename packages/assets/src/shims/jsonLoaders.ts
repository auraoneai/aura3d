import type { AnimationClip } from "@aura3d/animation";
import type { Geometry } from "@aura3d/rendering";
import type { FileLoaderOptions } from "../FileLoader.js";
import { clips as _clips, geometry as _geometry } from "../JSONAssetLoaders.js";

export const clips: {
  readonly parse: (input: unknown) => AnimationClip[];
  load(url: string, options?: FileLoaderOptions): Promise<AnimationClip[]>;
} = _clips;
export const geometry: {
  readonly parse: (input: unknown) => Geometry;
  load(url: string, options?: FileLoaderOptions): Promise<Geometry>;
} = _geometry;
