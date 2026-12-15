/** Root selection and native chain admission must agree before a temporal frame is prepared. */
export function webgpuTaaEligible(post: {
  readonly temporal?: unknown;
  readonly taa?: unknown;
  readonly sampleCount?: number;
  readonly execution?: string;
}, pipeline: { readonly taa?: unknown; readonly antiAliasing?: unknown }): boolean {
  return !!(post.temporal && post.taa && (pipeline.taa || pipeline.antiAliasing === "taa")
    && (post.sampleCount ?? 1) === 1 && post.execution !== "cpu-deterministic");
}
