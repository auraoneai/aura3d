import type { RendererPostProcessOptions } from "../Renderer";
import { registeredPostPasses, type PostPassDescriptor, type PostPipelineOptions } from "../contracts/post";

/** Resolve live chains at draw time. The compiled scene can predate addChain, setEnabled and release. */
export function resolveOutputPasses(options: RendererPostProcessOptions): RendererPostProcessOptions {
  if (!options.v2 || !options.pipeline || options.execution === "cpu-deterministic") return options;
  const pipeline = options.pipeline as PostPipelineOptions;
  const registered = registeredPostPasses();
  if (!registered.some(p => p.activeOutputRole) && !pipeline.customPasses?.some(p => p.activeOutputRole)) return options;
  const scope = options.postFrameContext?.scopeId ?? options.postFrameContext?.diagnosticToken?.scopeId;
  const merged = new Map<string, PostPassDescriptor>();
  let tone: PostPassDescriptor | undefined;
  let film = false;
  for (const pass of [...(pipeline.customPasses ?? []), ...registered]) {
    if (pass.postScopeMatches?.(scope) === false || merged.has(pass.id)) continue;
    merged.set(pass.id, pass);
    const role = pass.activeOutputRole?.();
    if (role === "film") film = true;
    if (role !== "tone-map") continue;
    if (tone || pass.insertAt !== "before-tonemap" || pass.space !== "linear-hdr"
      || pass.swap === false || pass.source || pass.destination) {
      throw new Error("POST_FIELD_UNSUPPORTED: expected one scene-linear toneMap before output");
    }
    tone = pass;
  }
  const suppressGrain = film && pipeline.presetFilmGrain;
  if (!tone && !suppressGrain) return options;
  if (tone) {
    // Both backends merge the bag before the registry by id. Preserve ordering and scope
    // without mutating a descriptor shared by views with different exposures.
    const uniforms = tone.uniforms;
    merged.set(tone.id, { ...tone, uniforms: frame => ({ ...uniforms?.(frame), a3dToneExposure: pipeline.exposure }) });
  }
  return {
    ...options,
    ...(tone ? { toneMapping: { ...(options.toneMapping || {}), operator: "linear", exposure: 1 } } : {}),
    pipeline: {
      ...pipeline,
      ...(suppressGrain ? { filmGrain: undefined } : {}),
      ...(tone ? { customPasses: [...merged.values()], toneMapping: "linear", exposure: 1 } : {})
    }
  };
}
