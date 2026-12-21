/**
 * `renderer.pathTrace` production glue (loaded on demand when a scene holds a path trace node).
 *
 * Per rendered frame: finds the scene's path trace node, runs its `ScenePathTracer` over the frame's render items,
 * collected lights and environment lighting, and appends a display pass to the frame's post pipeline bag. The display
 * pass runs at `after-taa` (before bloom and tone mapping) and writes `traced + raster * (1 - coverage)`, so the
 * frame's post stack applies to the traced image and pixels whose primary ray escapes keep the raster background.
 */

import type { PostPassDescriptor, Renderer, RenderItem, RenderSource, Texture } from "@aura3d/rendering";
import { runtimeQualityDeviceStateFor } from "@aura3d/rendering";
import type { AuraSceneSnapshot } from "../nodes/types.js";
import { findPathTraceSpecs, publishPathTraceStats, type AuraPathTraceNodeSpec } from "../pathtrace/state.js";
import { PT_DISPLAY_PASS_GLSL } from "../pathtrace/shaders.js";
import { ScenePathTracer, type ScenePathTraceCamera, type ScenePathTraceOutput, type ScenePathTracerSettings } from "../pathtrace/runtime.js";

export interface ProductionPathTracer {
  /** Traces this frame and returns the source with the display pass appended (the source itself when not tracing). */
  prepare(source: RenderSource, snapshot: AuraSceneSnapshot, camera: ScenePathTraceCamera | undefined, width: number, height: number): RenderSource;
  /** Whether the scene still holds an enabled path trace node. */
  active(snapshot: AuraSceneSnapshot): boolean;
  dispose(): void;
}

type Tier = "low" | "medium" | "high" | "ultra";

/** Settings of one node for the device's current quality tier (explicit options win over the tier defaults). */
export function resolvePathTraceSettings(spec: AuraPathTraceNodeSpec, tier: Tier): ScenePathTracerSettings {
  const tierScale = tier === "low" ? 0.5 : tier === "medium" ? 0.75 : 1;
  const tierTexture = tier === "low" || tier === "medium" ? 256 : 512;
  const bounceCap = tier === "low" ? 3 : tier === "medium" ? 5 : 32;
  const maxBounces = Math.min(spec.maxBounces, bounceCap);
  return {
    denoise: spec.denoise,
    maxBounces,
    samplesPerFrame: spec.samplesPerFrame,
    progressive: spec.progressive,
    russianRouletteBounce: Math.min(spec.russianRouletteBounce, maxBounces),
    radianceClamp: spec.radianceClamp,
    resolutionScale: spec.resolutionScale ?? tierScale,
    maxSamples: spec.maxSamples,
    maxTriangles: spec.maxTriangles,
    atlasTileSize: spec.textureSize ?? tierTexture
  };
}

/** The display pass descriptor for one tracer; `output()` supplies this frame's textures. */
export function pathTraceDisplayPass(id: string, encoded: boolean, output: () => ScenePathTraceOutput | null): PostPassDescriptor {
  const glsl = encoded
    ? PT_DISPLAY_PASS_GLSL.replace("vec3 traced = texture(u_pathTraced, v_uv).rgb;", "vec3 tracedEncoded = texture(u_pathTraced, v_uv).rgb;\n  vec3 traced = tracedEncoded / max(1.0 - tracedEncoded, vec3(1e-3));")
    : PT_DISPLAY_PASS_GLSL;
  return {
    id: `aura3d.pathTrace.display.${id}${encoded ? ".encoded" : ""}`,
    owner: "prd03",
    flag: "A3D_QR_POST",
    space: "linear-hdr",
    insertAt: "after-taa",
    inputs: ["color"],
    fragment: { glsl },
    order: -1_000_000,
    gpuOnly: true,
    enabled: () => output() !== null,
    textures: () => {
      const out = output();
      return out ? { u_pathTraced: out.color, u_pathTraceCoverage: out.coverage } as Record<string, Texture> : {};
    }
  } as PostPassDescriptor;
}

function itemsOf(source: RenderSource): RenderItem[] {
  return [...(source.collectRenderItems?.() ?? []), ...(source.renderItems ?? [])];
}

export function createProductionPathTracer(renderer: Renderer, warn: (message: string) => void, mountTier?: Tier): ProductionPathTracer {
  const tracers = new Map<string, { tracer: ScenePathTracer; output: ScenePathTraceOutput | null; passes: Map<boolean, PostPassDescriptor> }>();
  const reported = new Set<string>();
  const report = (message: string): void => {
    if (reported.has(message)) return;
    reported.add(message);
    warn(message);
  };
  // The governor's live post tier wins; otherwise the app's explicit `renderer.quality` tier; otherwise high.
  const tierOf = (): Tier => (runtimeQualityDeviceStateFor(renderer.device)?.postTier as Tier | undefined) ?? mountTier ?? "high";
  const retire = (keep: ReadonlySet<string>): void => {
    for (const [id, entry] of tracers) {
      if (keep.has(id)) continue;
      entry.tracer.dispose();
      publishPathTraceStats(id, null);
      tracers.delete(id);
    }
  };
  return {
    active(snapshot) {
      return findPathTraceSpecs(snapshot.nodes).some((spec) => spec.enabled);
    },
    prepare(source, snapshot, camera, width, height) {
      const specs = findPathTraceSpecs(snapshot.nodes).filter((spec) => spec.enabled);
      retire(new Set(specs.slice(0, 1).map((spec) => spec.id)));
      const spec = specs[0];
      if (!spec) return source;
      if (specs.length > 1) report("PATH_TRACE_MULTIPLE_NODES: a scene holds more than one enabled renderer.pathTrace node; the first one traces the frame.");
      if (source.views?.length) {
        // Each authored view (camera array, stereo eye) has its own camera; one traced image cannot serve them all.
        report("PATH_TRACE_VIEWS: this frame renders authored camera views (cameras.array / cameras.stereo); those views are drawn by the raster pass.");
        return source;
      }
      if (!camera) {
        report("PATH_TRACE_CAMERA_REQUIRED: the frame has no resolved camera; it is drawn by the raster pass.");
        return source;
      }
      const settings = resolvePathTraceSettings(spec, tierOf());
      let entry = tracers.get(spec.id);
      if (!entry) {
        const tracer = new ScenePathTracer(renderer.device, settings);
        entry = { tracer, output: null, passes: new Map() };
        tracers.set(spec.id, entry);
        publishPathTraceStats(spec.id, () => tracer.stats());
      } else {
        entry.tracer.updateSettings(settings);
      }
      const current = entry;
      current.output = current.tracer.frame({
        items: itemsOf(source),
        lights: [...(source.collectedLights ?? [])],
        environment: source.environmentLighting,
        camera,
        width,
        height
      });
      for (const warning of current.tracer.stats().warnings) report(warning);
      if (!current.output) return source;
      const post = source.postprocess;
      const pipeline = post && typeof post === "object" ? (post as { pipeline?: unknown }).pipeline : undefined;
      if (!pipeline || typeof pipeline !== "object") {
        report("PATH_TRACE_POST_UNAVAILABLE: this frame has no HDR post pipeline, so the traced image cannot be composited; the raster frame is shown.");
        return source;
      }
      const encoded = current.output.encoded;
      let pass = current.passes.get(encoded);
      if (!pass) {
        pass = pathTraceDisplayPass(spec.id, encoded, () => current.output);
        current.passes.set(encoded, pass);
      }
      const bag = pipeline as { customPasses?: readonly PostPassDescriptor[] };
      return {
        ...source,
        postprocess: {
          ...(post as object),
          pipeline: { ...bag, customPasses: [pass, ...(bag.customPasses ?? [])] }
        } as RenderSource["postprocess"]
      };
    },
    dispose() {
      retire(new Set());
    }
  };
}
