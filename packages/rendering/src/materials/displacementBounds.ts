import type { Bounds3 } from "../Geometry";

/** Local envelope for red-channel displacement in [0,1], before instance and model transforms. */
export function displacementBounds(bounds: Bounds3, material?: { getParameter(name: string): unknown }): Bounds3 {
  const binding = material?.getParameter("u_displacementTexture") as { texture?: { disposed?: boolean } } | undefined;
  if (!binding?.texture || binding.texture.disposed) return bounds;
  const scale = Number(material!.getParameter("u_displacementScale") ?? 1);
  const bias = Number(material!.getParameter("u_displacementBias") ?? 0);
  const delta = Math.max(Math.abs(bias), Math.abs(scale + bias));
  if (!Number.isFinite(delta) || delta === 0) return bounds;
  const { min, max } = bounds;
  return { min: [min[0] - delta, min[1] - delta, min[2] - delta], max: [max[0] + delta, max[1] + delta, max[2] + delta] };
}
