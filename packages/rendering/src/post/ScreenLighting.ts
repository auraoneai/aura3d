import type { PostPipelineOptions } from "../contracts/post";
import type { GtaoOptions } from "./PostGraph";

export type ScreenLight = { kind: "sao"; options: Partial<Pick<GtaoOptions, "radius" | "intensity" | "depthCutoff" | "scale" | "bias">> }
  | { kind: "ssgi"; options: NonNullable<PostPipelineOptions["indirectLight"]> };

/** Both devices use the same five vec4s. Projection offset includes jitter and off-axis views. */
export function screenLightUniforms(light: ScreenLight, projection: ArrayLike<number>, ortho: boolean): Float32Array {
  const sao = light.kind === "sao" ? light.options : undefined;
  const gi = light.kind === "ssgi" ? light.options : undefined;
  const bounded = (value: number | undefined, fallback: number, max = 65504) =>
    Number.isFinite(value) ? Math.max(0, Math.min(max, value!)) : fallback;
  const diffuse = gi?.diffuseColor, probe = gi?.probeColor;
  return new Float32Array([
    projection[0]!, projection[5]!, ortho ? projection[12]! : -projection[8]!, ortho ? projection[13]! : -projection[9]!,
    bounded(light.options.radius, sao ? 0.35 : 2), bounded(light.options.intensity, 1),
    bounded(light.options.depthCutoff, sao ? 0.5 : 0.05), ortho ? 1 : 0,
    bounded(sao?.scale, 1), bounded(sao?.bias, 0.002), sao ? 1 : 0, 0,
    bounded(diffuse?.r, 0.8, 1), bounded(diffuse?.g, 0.8, 1), bounded(diffuse?.b, 0.8, 1), 0,
    bounded(probe?.r, 0), bounded(probe?.g, 0), bounded(probe?.b, 0), 0
  ]);
}
