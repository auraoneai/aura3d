import {
  AnimationClip,
  AnimationTrack,
  BooleanKeyframeTrack,
  ColorKeyframeTrack,
  NumberKeyframeTrack,
  QuaternionKeyframeTrack,
  StringKeyframeTrack,
  VectorKeyframeTrack
} from "@aura3d/animation/asset-runtime";
import type { Geometry } from "@aura3d/rendering";
import { FileLoader, type FileLoaderOptions } from "./FileLoader.js";
import { parseGeometry } from "./GeometryJSONParser.js";
import { registerObjectDocumentClipParser } from "./ObjectDocument.js";

type RecordJSON = Record<string, unknown>;
function record(input: unknown, label: string): RecordJSON {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`Expected ${label} object`);
  return input as RecordJSON;
}
function numbers(input: unknown, label: string): number[] {
  if (!Array.isArray(input) || !input.every(Number.isFinite)) throw new TypeError(`Expected finite numbers for ${label}`);
  return input;
}

function interpolation(mode: unknown) {
  switch (mode) {
    case undefined: case 2301: case "linear": return "linear";
    case 2300: case "discrete": case "step": return "step";
    case 2302: case "smooth": return "smooth";
    default: throw new TypeError("Unsupported track interpolation");
  }
}

function parseTrack(input: unknown, fps: number): AnimationTrack {
  const track = record(input, "track");
  if (Array.isArray(track.keyframes)) return AnimationTrack.fromJSON(track as Parameters<typeof AnimationTrack.fromJSON>[0]);
  if (typeof track.name !== "string" || typeof track.type !== "string") throw new TypeError("Expected track name and type");
  const target = track.name.replace(/^(?:.*\.)?bones\[([^\]]+)\]\./, "$1.")
    .replace(/\.quaternion$/, ".rotation").replace(/\.position$/, ".translation");
  const times = numbers(track.times, "times").map(time => time / fps);
  const mode = interpolation(track.interpolation);
  const type = track.type.toLowerCase();
  if (type === "bool" || type === "boolean" || type === "string") {
    if (track.interpolation !== undefined && mode !== "step") throw new TypeError("Boolean and string tracks require step interpolation");
    if (!Array.isArray(track.values)) throw new TypeError("Expected track values");
    return type === "string" ? StringKeyframeTrack(target, times, track.values) : BooleanKeyframeTrack(target, times, track.values);
  }
  const values = numbers(track.values, "values");
  switch (type) {
    case "float": case "number": case "scalar": return NumberKeyframeTrack(target, times, values, mode);
    case "vector": case "vector3": return VectorKeyframeTrack(target, times, values, mode);
    case "vector2": case "vector4": return VectorKeyframeTrack(target, times, values, mode, type === "vector2" ? 2 : 4);
    case "quaternion": return QuaternionKeyframeTrack(target, times, values, mode);
    case "color": return ColorKeyframeTrack(target, times, values, mode);
    default: throw new TypeError(`Unsupported track type ${type}`);
  }
}

function parseClips(input: unknown): AnimationClip[] {
  return (Array.isArray(input) ? input : [input]).map((entry, index) => {
    const clip = record(entry, "clip");
    if (!Array.isArray(clip.tracks)) throw new TypeError("Expected clip tracks");
    const fps = clip.fps ?? 1;
    if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) throw new RangeError("Expected positive fps");
    if (clip.duration !== undefined && typeof clip.duration !== "number") throw new TypeError("Expected numeric duration");
    if (clip.events !== undefined && !Array.isArray(clip.events)) throw new TypeError("Expected clip events");
    return new AnimationClip({
      name: typeof clip.name === "string" && clip.name.trim() ? clip.name : `clip-${index}`,
      duration: clip.duration === -1 ? undefined : clip.duration,
      tracks: clip.tracks.map(track => parseTrack(track, fps)),
      events: clip.events
    });
  });
}

/** Returns one clip per document entry. External key times use fps, explicit durations are in seconds. */
export const clips = {
  parse: parseClips,
  async load(url: string, options: FileLoaderOptions = {}): Promise<AnimationClip[]> {
    return parseClips(await new FileLoader().setResponseType("json").loadAsync(url, undefined, options));
  }
};

registerObjectDocumentClipParser((entry) => parseClips([entry])[0]!);

/** Recomputes bounds from vertex data and converts absolute morphs to packed deltas. */
export const geometry = {
  parse: parseGeometry,
  async load(url: string, options: FileLoaderOptions = {}): Promise<Geometry> {
    return parseGeometry(await new FileLoader().setResponseType("json").loadAsync(url, undefined, options));
  }
};
