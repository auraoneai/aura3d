/**
 * `renderer.pathTrace` production glue (loaded on demand when a scene holds a path trace node).
 *
 * Per rendered frame: finds the scene's path trace node, runs its `ScenePathTracer` over the frame's render items,
 * collected lights and environment lighting, and appends a display pass to the frame's post pipeline bag. The display
 * pass runs at `after-taa` (before bloom and tone mapping) and writes `traced + raster * (1 - coverage)`, so the
 * frame's post stack applies to the traced image and pixels whose primary ray escapes keep the raster background.
 */

import type { PostPassDescriptor, Renderer, RenderItem, RenderSource, Texture } from "@aura3d/rendering";
import { runtimeQualityDeviceStateFor, Sampler, TextureBinding } from "@aura3d/rendering";
import type { AuraSceneSnapshot } from "../nodes/types.js";
import { findPathTraceSpecs, publishPathTraceStats, readPathTraceStats, type AuraPathTraceNodeSpec } from "../pathtrace/state.js";

const readIdle = () => readPathTraceStats("\u0000idle");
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
  // Two of a path's bounces cross a glass object: with fewer than five, light behind it never reaches the eye.
  const bounceCap = tier === "low" ? 5 : tier === "medium" ? 6 : 32;
  const maxBounces = Math.min(spec.maxBounces, bounceCap);
  return {
    denoise: spec.denoise,
    maxBounces,
    samplesPerFrame: spec.samplesPerFrame,
    progressive: spec.progressive,
    russianRouletteBounce: Math.min(spec.russianRouletteBounce, maxBounces),
    radianceClamp: spec.radianceClamp,
    sampler: spec.sampler,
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

/**
 * The environment light the raster frame is lit by. A bound environment probe (every built-in or HDRI environment)
 * travels beside `environmentLighting`, which then only holds the fallback the renderer would otherwise use.
 */
export function tracedEnvironment(source: RenderSource): RenderSource["environmentLighting"] {
  const meta = source as RenderSource & {
    readonly environmentProbe?: { readonly specularCube: Texture } | null;
    readonly environmentProbeDiffuseIntensity?: number;
    readonly environmentProbeAmbient?: { readonly color: readonly number[]; readonly intensity: number } | null;
    readonly environmentProbeHemisphere?: NonNullable<Exclude<RenderSource["environmentLighting"], false | undefined>["hemisphere"]> | null;
    readonly environmentProbeRotation?: number | readonly number[];
  };
  const probe = meta.environmentProbe;
  if (!probe || source.environmentLighting === false) return source.environmentLighting;
  const settings = source.scene?.environment;
  const rotation = settings?.rotation ?? meta.environmentProbeRotation;
  const yaw = typeof rotation === "number" ? rotation : (rotation as readonly number[] | undefined)?.[1] ?? 0;
  const ambient = meta.environmentProbeAmbient;
  return {
    color: [ambient?.color[0] ?? 1, ambient?.color[1] ?? 1, ambient?.color[2] ?? 1], intensity: ambient?.intensity ?? 0,
    environmentCubeMapTexture: new TextureBinding({ name: "u_ptEnvCube", texture: probe.specularCube, required: true, ready: true,
      sampler: new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" }) }),
    environmentMapIntensity: (meta.environmentProbeDiffuseIntensity ?? 1) * (settings?.intensity ?? 1),
    environmentMapRotation: yaw / (2 * Math.PI),
    environmentMapEncoding: "linear",
    environmentProbe: probe as never,
    ...(meta.environmentProbeHemisphere ? { hemisphere: meta.environmentProbeHemisphere } : {})
  };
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
  const published = new Set<string>();
  const retire = (keep: ReadonlySet<string>): void => {
    for (const [id, entry] of tracers) {
      if (keep.has(id)) continue;
      entry.tracer.dispose();
      tracers.delete(id);
    }
    if (keep.size === 0) for (const id of published) publishPathTraceStats(id, null);
  };
  return {
    active(snapshot) {
      return findPathTraceSpecs(snapshot.nodes).some((spec) => spec.enabled);
    },
    prepare(source, snapshot, camera, width, height) {
      const specs = findPathTraceSpecs(snapshot.nodes).filter((spec) => spec.enabled);
      const spec = specs[0];
      if (!spec) { retire(new Set()); return source; }
      if (specs.length > 1) report("PATH_TRACE_MULTIPLE_NODES: a scene holds more than one enabled renderer.pathTrace node; the first one traces the frame.");
      const settings = resolvePathTraceSettings(spec, tierOf());
      const used = new Set<string>();
      const baseItems = itemsOf(source);
      const lights = [...(source.collectedLights ?? [])];
      // One tracer (own BVH packing cache, accumulation and denoise targets) per traced view.
      const traceInto = (key: string, viewCamera: ScenePathTraceCamera, w: number, h: number, post: RenderSource["postprocess"], extraItems: readonly RenderItem[] = []): RenderSource["postprocess"] | null => {
        used.add(key);
        let entry = tracers.get(key);
        if (!entry) {
          entry = { tracer: new ScenePathTracer(renderer.device, settings), output: null, passes: new Map() };
          tracers.set(key, entry);
        } else {
          entry.tracer.updateSettings(settings);
        }
        const current = entry;
        current.output = current.tracer.frame({ items: extraItems.length ? [...baseItems, ...extraItems] : baseItems, lights, environment: tracedEnvironment(source), camera: viewCamera, width: w, height: h });
        for (const warning of current.tracer.stats().warnings) report(warning);
        if (!current.output) return null;
        const pipeline = post && typeof post === "object" ? (post as { pipeline?: unknown }).pipeline : undefined;
        if (!pipeline || typeof pipeline !== "object") {
          report("PATH_TRACE_POST_UNAVAILABLE: this frame (or view) has no HDR post pipeline, so the traced image cannot be composited; the raster frame is shown.");
          return null;
        }
        const encoded = current.output.encoded;
        let pass = current.passes.get(encoded);
        if (!pass) {
          pass = pathTraceDisplayPass(key, encoded, () => current.output);
          current.passes.set(encoded, pass);
        }
        const bag = pipeline as { customPasses?: readonly PostPassDescriptor[] };
        return { ...(post as object), pipeline: { ...bag, customPasses: [pass, ...(bag.customPasses ?? [])] } } as RenderSource["postprocess"];
      };
      let result: RenderSource = source;
      if (source.views?.length) {
        // cameras.array / cameras.stereo: every view is traced from its own camera at its own viewport size, with its
        // own running mean, and composited through its own post pipeline.
        const views = source.views.map((view, index) => {
          if (view.postprocess === false) {
            report("PATH_TRACE_VIEW_POST_DISABLED: a camera view sets postprocess: false, so it has no post chain to composite the traced image into; that view shows the raster pass.");
            return view;
          }
          const post = view.postprocess === undefined || view.postprocess === true ? source.postprocess : view.postprocess;
          const viewCamera: ScenePathTraceCamera = { ...(view.camera as ScenePathTraceCamera), ...(view.cameraPosition ? { position: view.cameraPosition } : {}) };
          const composed = traceInto(`${spec.id}@view:${view.id ?? index}`, viewCamera, Math.max(1, Math.round(view.viewport.width)), Math.max(1, Math.round(view.viewport.height)), post, view.additionalRenderItems);
          return composed ? { ...view, postprocess: composed } : view;
        });
        result = { ...source, views };
      } else if (!camera) {
        report("PATH_TRACE_CAMERA_REQUIRED: the frame has no resolved camera; it is drawn by the raster pass.");
      } else {
        const composed = traceInto(spec.id, camera, width, height, source.postprocess);
        if (composed) result = { ...source, postprocess: composed };
      }
      retire(used);
      const keys = [...used];
      published.add(spec.id);
      publishPathTraceStats(spec.id, () => {
        const all = keys.map((key) => tracers.get(key)?.tracer.stats()).filter((stats): stats is NonNullable<typeof stats> => stats !== undefined);
        const first = all[0] ?? readIdle();
        return source.views?.length ? { ...first, views: all } : first;
      });
      return result;
    },
    dispose() {
      retire(new Set());
    }
  };
}
