import type { AnimationClip } from "@aura3d/animation";
import type { Geometry } from "@aura3d/rendering";
import { FileLoader, type FileLoaderOptions } from "./FileLoader.js";
import { parseGeometry } from "./GeometryJSONParser.js";
import { parseClips } from "./ClipJSONParser.js";

/** Returns one clip per document entry. External key times use fps, explicit durations are in seconds. */
export const clips = {
  parse: parseClips,
  async load(url: string, options: FileLoaderOptions = {}): Promise<AnimationClip[]> {
    return parseClips(await new FileLoader().setResponseType("json").loadAsync(url, undefined, options));
  }
};

/** Recomputes bounds from vertex data and converts absolute morphs to packed deltas. */
export const geometry = {
  parse: parseGeometry,
  async load(url: string, options: FileLoaderOptions = {}): Promise<Geometry> {
    return parseGeometry(await new FileLoader().setResponseType("json").loadAsync(url, undefined, options));
  }
};
