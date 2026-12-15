import type { CameraLike, Renderer, RendererInput, RenderItem, RenderMaterial, RenderSource, RenderTarget } from "@aura3d/rendering";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import { withDefaultPostPassAnchor } from "./postChain.js";

export interface ScenePassOptions {
  readonly name?: string;
  readonly viewKey: string;
  readonly renderer: Pick<Renderer, "render">;
  readonly scene: RenderSource;
  readonly camera: CameraLike;
  readonly override?: RenderMaterial;
  readonly destination: RenderTarget | (() => RenderTarget);
  readonly viewport?: RendererInput["viewport"];
  readonly clear?: RendererInput["loadOps"];
  readonly saveAs?: string;
  readonly swap?: boolean;
  readonly enabled?: boolean;
}

/** Passes draw before the main frame. Never enter a renderer recursively from inside its own post stages. */
export function drawScenePass(options: ScenePassOptions): RenderTarget {
  const target = typeof options.destination === "function" ? options.destination() : options.destination;
  if (!target || target.disposed || target.colorTexture.disposed || target.depthOnly || (target.dimension ?? "2d") !== "2d") {
    throw new Error(`POSTPROCESS_SCENE_DESTINATION_INVALID:${options.viewKey}`);
  }
  const { scene, override } = options;
  const { renderTarget: _target, views: _views, collectRenderItems, renderItems, ...settings } = scene;
  const items = collectRenderItems ? collectRenderItems.call(scene) : renderItems;
  const validate = (material?: RenderMaterial) => {
    if (material?.textureBindingsSnapshot?.().some(binding => binding.texture === target.colorTexture)) {
      throw new Error(`POSTPROCESS_SCENE_FEEDBACK:${options.viewKey}`);
    }
  };
  validate(override);
  const replace = (item: RenderItem): RenderItem => {
    if (!override) validate(item.material);
    return override ? { ...item, material: override } : item;
  };
  if (!override && scene.materialLibrary) {
    const library = scene.materialLibrary;
    for (const material of library instanceof Map ? library.values() : Object.values(library)) validate(material);
  }
  const source: RenderSource = {
    ...settings, postprocess: false,
    ...(items ? { renderItems: Array.from(items, replace) } : {}),
    ...(override && scene.scene ? { materialLibrary: new Proxy({}, { get: () => override, has: () => true }) } : {})
  };
  options.renderer.render({ source, camera: options.camera, target,
    ...(options.viewport ? { viewport: options.viewport } : {}),
    ...(options.clear ? { loadOps: options.clear } : {}) });
  return target;
}

export function scenePass(options: ScenePassOptions): AuraCustomPostPass {
  if (!options.viewKey?.trim() || !options.renderer || !options.scene || !options.camera || !options.destination) {
    throw new Error("POSTPROCESS_SCENE_INVALID");
  }
  return withDefaultPostPassAnchor({
    name: options.name ?? options.viewKey, insertAt: "after-tonemap",
    fragment: { glsl: "uniform sampler2D a3d_scene; void main() { outColor = texture(a3d_scene, v_uv); }" },
    ...(options.saveAs ? { saveAs: options.saveAs } : {}),
    ...(options.swap !== undefined ? { swap: options.swap } : {}),
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
    sceneDraw: options
  });
}

/** One extra scene draw and one single-channel mask read per fragment. Keep the mask local to this group. */
export function geometryMask(options: ScenePassOptions & {
  readonly reference: number;
  readonly passes: readonly AuraCustomPostPass[];
  readonly invert?: boolean;
}): readonly AuraCustomPostPass[] {
  if (!Number.isInteger(options.reference) || options.reference < 1 || options.reference > 255) throw new Error("POSTPROCESS_MASK_REFERENCE");
  const buffer = `mask-${options.viewKey}`;
  const geometry = scenePass({ ...options, saveAs: buffer, swap: false,
    clear: { color: "clear", depth: "clear", clearColor: [0, 0, 0, 0] } });
  return [Object.assign(geometry, {
    fragment: { glsl: `uniform sampler2D a3d_scene; void main() {
      float m = step(0.5, texture(a3d_scene, v_uv).a);
      outColor = vec4(m * ${options.reference}.0 / 255.0, 0.0, 0.0, m);
    }` },
    maskCost: { method: "texture" as const, sceneDraws: 1 as const, fullscreenDraws: 1 as const, readsPerFragment: 1 as const }
  }), ...options.passes.map(pass => {
    if (pass.mask) throw new Error("POSTPROCESS_MASK_NESTED");
    return { ...pass, mask: { buffer, reference: options.reference, invert: options.invert ?? false } };
  })];
}
