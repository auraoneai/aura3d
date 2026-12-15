import { validatePostView, type PostTargetOptions } from "./targetScope.js";
import { sceneAttachments, type SceneOutputOptions } from "./sceneOutputs.js";
import type { CameraLike, RenderDeviceDiagnostics, Renderer, RendererInput, RenderItem, RenderMaterial, RenderSource, RenderTarget } from "@aura3d/rendering";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import { withDefaultPostPassAnchor } from "./postChain.js";

export interface ScenePassOptions {
  readonly name?: string;
  readonly viewKey: string;
  readonly renderer: Pick<Renderer, "render"> & Partial<Pick<Renderer, "device" | "collectSceneGuideItems">>;
  readonly outputs?: SceneOutputOptions;
  /** A colour-disabled stencil writer before the alpha resolve draw. */
  readonly stencilWriter?: RenderMaterial;
  readonly scene: RenderSource;
  readonly camera: CameraLike;
  readonly override?: RenderMaterial;
  readonly destination: RenderTarget | (() => RenderTarget);
  readonly viewport?: RendererInput["viewport"];
  readonly clear?: RendererInput["loadOps"];
  readonly loadOp?: PostTargetOptions["loadOp"];
  readonly storeOp?: PostTargetOptions["storeOp"];
  /** Colour space the scene surface supplies to the fullscreen chain. */
  readonly inputSpace?: PostTargetOptions["inputSpace"];
  readonly saveAs?: string;
  readonly swap?: boolean;
  readonly enabled?: boolean;
}

/** Snapshot explicit items once so auxiliary draws see the same animation frame and iterators. */
export function snapshotScenePass(options: ScenePassOptions): ScenePassOptions {
  const { collectRenderItems, renderItems, ...settings } = options.scene;
  const items = collectRenderItems ? collectRenderItems.call(options.scene) : renderItems;
  return items ? { ...options, scene: { ...settings, renderItems: Array.from(items) } } : options;
}

/** Passes draw before the main frame. Never enter a renderer recursively from inside its own post stages. */
export function drawScenePass(options: ScenePassOptions, report?: (frame: RenderDeviceDiagnostics) => void): RenderTarget {
  const target = typeof options.destination === "function" ? options.destination() : options.destination;
  if (!target || target.disposed || target.colorTexture.disposed || target.depthOnly || (target.dimension ?? "2d") !== "2d") {
    throw new Error(`POSTPROCESS_SCENE_DESTINATION_INVALID:${options.viewKey}`);
  }
  if (options.viewport) validatePostView(target, options.viewport);
  if (options.inputSpace && (options.inputSpace === "display" ? target.colorTexture.format !== "rgba8"
    : !["rgba16f", "rgba32f"].includes(target.colorTexture.format))) throw new Error("POST_SCENE_INPUT_SPACE");
  const { scene, override } = options;
  const { renderTarget: _target, views: _views, collectRenderItems, renderItems, ...settings } = scene;
  const items = collectRenderItems ? collectRenderItems.call(scene) : renderItems;
  const validate = (material?: RenderMaterial) => {
    if (material?.textureBindingsSnapshot?.().some(binding => binding.texture && (binding.texture === target.colorTexture || target.colorTextures?.includes(binding.texture) || binding.texture === target.depthTexture))) {
      throw new Error(`POSTPROCESS_SCENE_FEEDBACK:${options.viewKey}`);
    }
  };
  validate(override);
  validate(options.stencilWriter);
  const replace = (item: RenderItem): RenderItem => {
    if (!override) validate(item.material);
    return override ? { ...item, material: override } : item;
  };
  if (!override && scene.materialLibrary) {
    const library = scene.materialLibrary;
    for (const material of library instanceof Map ? library.values() : Object.values(library)) validate(material);
  }
  const writerItems: RenderItem[] = [];
  const source: RenderSource = {
    ...settings, postprocess: false,
    ...(items ? { renderItems: Array.from(items, item => {
      if (options.stencilWriter) writerItems.push({ ...item, material: options.stencilWriter });
      return replace(item);
    }) } : {}),
    ...(override && scene.scene ? { materialLibrary: new Proxy({}, { get: () => override, has: () => true }) } : {})
  };
  const device = options.renderer.device;
  const restore = device?.capturePostPassState?.();
  const previous = restore ? undefined : device?.getRenderTarget?.();
  const convention = device?.getDepthConvention?.();
  const viewport = restore ? undefined : device?.captureState().get("viewport");
  const loadOps = options.clear ?? (options.loadOp ? { color: options.loadOp, depth: options.loadOp, stencil: options.loadOp } : undefined);
  try {
    if (options.stencilWriter) {
      const writer = options.stencilWriter;
      options.renderer.render({ source: { ...source, ...(items ? { renderItems: writerItems } : {}),
        ...(scene.scene ? { materialLibrary: new Proxy({}, { get: () => writer, has: () => true }) } : {}) },
        camera: options.camera, target, ...(options.viewport ? { viewport: options.viewport } : {}),
        loadOps: { color: "clear", depth: "clear", stencil: "clear", clearColor: [0, 0, 0, 0] } });
    }
    const frame = options.renderer.render({ source, camera: options.camera, target,
      ...(options.viewport ? { viewport: options.viewport } : {}),
      ...(options.stencilWriter ? { loadOps: { color: "load", depth: "load", stencil: "load" } as const } : loadOps ? { loadOps } : {}) });
    if (frame) report?.(frame);
  } finally {
    restore?.();
    if (device && previous !== undefined && device.getRenderTarget?.() !== previous) device.setRenderTarget(previous);
    if (!restore && convention && convention !== device?.getDepthConvention?.()) device?.setDepthConvention?.(convention);
    if (viewport === null) device?.resetViewport?.();
    if (typeof viewport === "string") {
      const [x, y, width, height] = viewport.split(",").map(Number);
      if (width! > 0 && height! > 0) device?.setViewport?.(x!, y!, width!, height!);
    }
  }
  return target;
}

export function scenePass(options: ScenePassOptions): AuraCustomPostPass {
  if (!options.viewKey?.trim() || !options.renderer || !options.scene || !options.camera || !options.destination) {
    throw new Error("POSTPROCESS_SCENE_INVALID");
  }
  if ((options.loadOp !== undefined && (options.clear || !["load", "clear"].includes(options.loadOp))) ||
      (options.storeOp !== undefined && options.storeOp !== "store") ||
      (options.inputSpace !== undefined && !["display", "linear-hdr"].includes(options.inputSpace))) {
    throw new Error("POST_SCENE_OPERATIONS");
  }
  const attachments = options.outputs ? sceneAttachments(options.outputs) : [];
  if (attachments.length && !options.renderer.device) throw new Error("POST_SCENE_DEVICE");
  const copy = attachments.length > 3 || !options.outputs?.material ? [] : attachments;
  const declarations = copy.map(({ channel }, i) =>
    `uniform sampler2D a3d_scene_${channel}; layout(location=${i + 1}) out vec4 a3d_out_${channel};`).join("\n");
  const stores = copy.map(({ channel }) =>
    `a3d_out_${channel} = texture(a3d_scene_${channel}, v_uv);`).join("\n");
  const pass: AuraCustomPostPass = {
    name: options.name ?? options.viewKey, insertAt: options.inputSpace === "linear-hdr" ? "before-tonemap" : "after-tonemap",
    fragment: { glsl: `uniform sampler2D a3d_scene; ${declarations}
      void main() { outColor = texture(a3d_scene, v_uv); ${stores} }` },
    ...(attachments.length ? { outputs: attachments.map(({ channel, format }) => ({ name: channel, format })) } : {}),
    ...(options.saveAs ? { saveAs: options.saveAs } : {}),
    ...(options.swap !== undefined ? { swap: options.swap } : {}),
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
    sceneDraw: options
  };
  return options.inputSpace ? pass : withDefaultPostPassAnchor(pass);
}

/** One extra scene draw and one single-channel mask read per fragment. Keep the mask local to this group. */
export function geometryMask(options: ScenePassOptions & {
  readonly reference: number;
  readonly passes: readonly AuraCustomPostPass[];
  readonly invert?: boolean;
}): readonly AuraCustomPostPass[] {
  if (!Number.isInteger(options.reference) || options.reference < 1 || options.reference > 255) throw new Error("POSTPROCESS_MASK_REFERENCE");
  if (options.outputs) throw new Error("POSTPROCESS_MASK_OUTPUTS");
  if (options.stencilWriter) {
    const state = (material: RenderMaterial) => ("baseMaterial" in material ? material.baseMaterial : material).renderState;
    const write = state(options.stencilWriter);
    const read = options.override && state(options.override);
    if (write.colorWrite.some(Boolean) || write.stencil?.reference !== options.reference ||
        (write.stencil.compare ?? "always") !== "always" || write.stencil.depthPass !== "replace" ||
        ((write.stencil.writeMask ?? 255) & 255) !== 255 ||
        !read?.colorWrite[3] || read.stencil?.reference !== options.reference || read.stencil.compare !== "equal" ||
        ((read.stencil.readMask ?? 255) & 255) !== 255 || read.stencil.depthPass !== "zero" ||
        ((read.stencil.writeMask ?? 255) & 255) !== 255) throw new Error("POSTPROCESS_MASK_STENCIL_STATE");
  }
  const buffer = `mask-${options.viewKey}`;
  const geometry = scenePass({ ...options, saveAs: buffer, swap: false,
    clear: { color: "clear", depth: "clear", clearColor: [0, 0, 0, 0] } });
  return [Object.assign(geometry, {
    fragment: { glsl: `uniform sampler2D a3d_scene; void main() {
      float m = step(0.5, texture(a3d_scene, v_uv).a);
      outColor = vec4(m * ${options.reference}.0 / 255.0, 0.0, 0.0, m);
    }` },
    maskCost: options.stencilWriter
      ? { method: "stencil" as const, sceneDraws: 2 as const, fullscreenDraws: 1 as const, readsPerFragment: 1 as const }
      : { method: "texture" as const, sceneDraws: 1 as const, fullscreenDraws: 1 as const, readsPerFragment: 1 as const }
  }), ...options.passes.map(pass => {
    if (pass.mask) throw new Error("POSTPROCESS_MASK_NESTED");
    return { ...pass, mask: { buffer, reference: options.reference, invert: options.invert ?? false } };
  })];
}
