import type { Renderer, RenderTarget } from "@aura3d/rendering";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import type { AuraTextureRef } from "../nodes/types.js";
import { drawScenePass, type ScenePassOptions } from "./scenePass.js";
import { withDefaultPostPassAnchor } from "./postChain.js";

type Side = Pick<ScenePassOptions, "scene" | "camera" | "clear" | "override" | "viewKey">;

export interface SceneTransitionOptions {
  readonly name?: string;
  readonly renderer: Pick<Renderer, "device" | "render">;
  readonly from: Side;
  readonly to: Side;
  /** Sampled once per frame, before either source draws. */
  readonly progress: number | (() => number);
  readonly mask?: AuraTextureRef;
  /** Width of the soft edge in normalized mask values. Zero makes a hard reveal. */
  readonly softness?: number;
  readonly size: () => { width: number; height: number };
}

function normalized(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError("POSTPROCESS_TRANSITION_RANGE");
  return value;
}

export function sceneTransition(options: SceneTransitionOptions): AuraCustomPostPass {
  if (typeof options.progress !== "function") normalized(options.progress);
  if (options.mask && options.mask.kind !== "aura-texture-ref") throw new Error("POSTPROCESS_TRANSITION_MASK");
  return withDefaultPostPassAnchor({
    name: options.name ?? "scene-transition", insertAt: "after-tonemap",
    sceneTransition: options,
    ...(options.mask ? { textures: { u_reveal: options.mask } } : {}),
    uniforms: { u_progress: 0, u_softness: normalized(options.softness ?? 0) },
    fragment: { glsl: `
uniform sampler2D u_from;
uniform sampler2D u_to;
uniform float u_progress;
uniform float u_softness;
${options.mask ? "uniform sampler2D u_reveal;" : ""}
void main() {
  float t = u_progress;
  ${options.mask ? `float m = texture(u_reveal, v_uv).r;
  if (t > 0.0 && t < 1.0) {
    float h = 0.5 * u_softness;
    if (h > 0.0) { t = smoothstep(m - h, m + h, t); }
    else { t = step(m, t); }
  }` : ""}
  outColor = mix(texture(u_from, v_uv), texture(u_to, v_uv), t);
}` }
  });
}

/** Each registration owns its attachments. Inactive sides borrow the active texture at endpoints. */
export function createSceneTransition(options: SceneTransitionOptions) {
  const { from, to, renderer } = options;
  const targets = new Map<Side, RenderTarget>();
  const release = (side: Side) => {
    const target = targets.get(side);
    targets.delete(side);
    target?.dispose();
  };
  const dispose = () => { for (const side of targets.keys()) release(side); };
  return {
    dispose,
    draw() {
      const progress = normalized(typeof options.progress === "function" ? options.progress() : options.progress);
      const { width, height } = options.size();
      if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)) throw new RangeError("POSTPROCESS_TRANSITION_SIZE");
      const active = new Set(progress === 0 ? [from] : progress === 1 ? [to] : [from, to]);
      for (const [side, target] of targets) {
        if (!active.has(side) || target.disposed || target.width !== width || target.height !== height) release(side);
      }
      try {
        for (const side of active) {
          const destination = targets.get(side) ?? renderer.device.createRenderTarget({
            width, height, depth: true, format: "rgba8", sampleCount: 1, label: `transition-${side.viewKey}`
          });
          targets.set(side, destination);
          drawScenePass({ ...side, renderer, destination });
        }
        const first = targets.get(from) ?? targets.get(to)!;
        return { progress, u_from: first.colorTexture, u_to: (targets.get(to) ?? first).colorTexture };
      } catch (error) { dispose(); throw error; }
    }
  };
}
